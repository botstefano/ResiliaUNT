import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { isAzureStudentAssigned } from "@/lib/azure-sql/access";
import sql from "mssql";
import { refreshDataMart } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const schema = z.object({
  id_estudiante: z.coerce.number().int().positive(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  indice_resiliencia: z.coerce.number().min(0).max(100),
  pensamientos_intrusivos: z.coerce.number().int().min(0),
  periodo_referencia_dias: z.coerce.number().int().min(1).max(365).default(30),
  cantidad_sesiones: z.coerce.number().int().min(0).max(1000).default(0),
  id_sala: z.number().int().positive().nullable().optional(),
});

export async function POST(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta) {
      return NextResponse.json({ error: "Solo un terapeuta puede registrar evaluaciones." }, { status: 403 });
    }
    const azureSchema = z.object({
      id_estudiante: z.coerce.number().int().positive(),
      fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      pensamientos_intrusivos: z.coerce.number().min(0).max(9999),
      periodo_referencia_dias: z.coerce.number().int().min(1).max(365).default(7),
      id_sala: z.coerce.number().int().positive(),
      // Legacy UI fields are accepted during the transition but never written as BRS.
      indice_resiliencia: z.unknown().optional(),
      cantidad_sesiones: z.unknown().optional(),
    });
    const parsed = azureSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Revisa la fecha, período y valor de pensamientos intrusivos. Selecciona una sala." }, { status: 400 });
    try {
      const pool = await getAzureSqlPool();
      if (!await isAzureStudentAssigned(pool, app.profile.id_terapeuta, parsed.data.id_estudiante)) {
        return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });
      }
      const room = await pool.request()
        .input("roomId", sql.Int, parsed.data.id_sala)
        .query<{ id_sala: number }>(`
          SELECT id_sala FROM oltp_resiliencia.sala_terapia WHERE id_sala = @roomId;
        `);
      if (!room.recordset.length) return NextResponse.json({ error: "La sala seleccionada no existe." }, { status: 400 });

      const result = await pool.request()
        .input("studentId", sql.Int, parsed.data.id_estudiante)
        .input("therapistId", sql.Int, app.profile.id_terapeuta)
        .input("roomId", sql.Int, parsed.data.id_sala)
        .input("date", sql.Date, new Date(parsed.data.fecha + "T12:00:00.000Z"))
        .input("intrusive", sql.Decimal(6, 2), parsed.data.pensamientos_intrusivos)
        .input("periodDays", sql.SmallInt, parsed.data.periodo_referencia_dias)
        .query(`
          INSERT INTO oltp_resiliencia.evaluacion_clinica
            (id_estudiante, id_terapeuta, id_sala, fecha,
             pensamientos_intrusivos, periodo_referencia_dias)
          OUTPUT INSERTED.id_evaluacion AS id_evaluacion,
                 INSERTED.fecha,
                 INSERTED.pensamientos_intrusivos,
                 INSERTED.periodo_referencia_dias
          VALUES (@studentId, @therapistId, @roomId, @date, @intrusive, @periodDays);
        `);
      return NextResponse.json({ evaluation: result.recordset[0], datamartRefreshed: false }, { status: 201 });
    } catch (error) {
      console.error("Error registrando evaluación clínica en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo registrar la evaluación clínica." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "terapeuta" || !profile.id_terapeuta) return NextResponse.json({ error: "Solo un terapeuta puede registrar evaluaciones." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Revisa los valores de la evaluación." }, { status: 400 });

  const { data: assignment } = await supabase.schema("oltp_resiliencia").from("terapeuta_estudiante")
    .select("id_asignacion").eq("id_terapeuta", profile.id_terapeuta)
    .eq("id_estudiante", parsed.data.id_estudiante).eq("activo", true).maybeSingle();
  if (!assignment) return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });

  if (parsed.data.id_sala) {
    const { data: room } = await supabase.schema("oltp_resiliencia").from("sala_terapia")
      .select("id_sala").eq("id_sala", parsed.data.id_sala).eq("activo", true).maybeSingle();
    if (!room) return NextResponse.json({ error: "La sala seleccionada no existe o está inactiva." }, { status: 400 });
  }

  const { data, error } = await supabase.schema("oltp_resiliencia").from("evaluacion_clinica").upsert({
    ...parsed.data,
    id_terapeuta: profile.id_terapeuta,
    id_sala: parsed.data.id_sala ?? null,
  }, { onConflict: "id_estudiante,fecha" })
    .select("id_evaluacion, fecha, indice_resiliencia, pensamientos_intrusivos").single();
  if (error) return NextResponse.json({ error: "No se pudo registrar la evaluación. Comprueba permisos y datos." }, { status: 400 });

  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ evaluation: data, datamartRefreshed }, { status: 201 });
}
