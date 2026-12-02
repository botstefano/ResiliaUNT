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
  periodo_referencia_dias: z.coerce.number().int().min(1).max(365).default(30),
  red_apoyo_activa: z.boolean(),
  contactos_activos: z.coerce.number().int().min(0).max(1000),
  interacciones_sociales: z.coerce.number().int().min(0).max(100000),
});

export async function POST(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta) {
      return NextResponse.json({ error: "Solo un terapeuta puede valorar la red de apoyo." }, { status: 403 });
    }
    const azureSchema = z.object({
      id_estudiante: z.coerce.number().int().positive(),
      fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      red_apoyo: z.enum(["Alta", "Media", "Baja"]),
      contactos_activos: z.coerce.number().int().min(0).max(1000),
      interacciones_sociales: z.coerce.number().int().min(0).max(100000),
    });
    const parsed = azureSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Revisa el nivel percibido de apoyo y los valores registrados." }, { status: 400 });
    try {
      const pool = await getAzureSqlPool();
      if (!await isAzureStudentAssigned(pool, app.profile.id_terapeuta, parsed.data.id_estudiante)) {
        return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });
      }
      const result = await pool.request()
        .input("studentId", sql.Int, parsed.data.id_estudiante)
        .input("date", sql.Date, new Date(parsed.data.fecha + "T12:00:00.000Z"))
        .input("supportLevel", sql.NVarChar(20), parsed.data.red_apoyo)
        .input("contacts", sql.Int, parsed.data.contactos_activos)
        .input("interactions", sql.Int, parsed.data.interacciones_sociales)
        .query(`
          MERGE oltp_resiliencia.registro_diario WITH (HOLDLOCK) AS target
          USING (SELECT @studentId AS id_estudiante, @date AS fecha) AS source
             ON target.id_estudiante = source.id_estudiante
            AND target.fecha = source.fecha
          WHEN MATCHED THEN
            UPDATE SET red_apoyo = @supportLevel,
                       contactos_activos = @contacts,
                       interacciones_sociales = @interactions
          WHEN NOT MATCHED THEN
            INSERT (id_estudiante, fecha, id_habito, intensidad, dias_registrados,
                    habito_completado, red_apoyo, contactos_activos, interacciones_sociales)
            VALUES (@studentId, @date, NULL, NULL, 0, 0, @supportLevel, @contacts, @interactions)
          OUTPUT INSERTED.id_registro, INSERTED.fecha, INSERTED.red_apoyo,
                 INSERTED.contactos_activos, INSERTED.interacciones_sociales;
        `);
      return NextResponse.json({ evaluation: result.recordset[0], datamartRefreshed: false }, { status: 201 });
    } catch (error) {
      console.error("Error registrando red de apoyo en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo guardar la valoración de apoyo." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "terapeuta" || !profile.id_terapeuta) return NextResponse.json({ error: "Solo un terapeuta puede valorar la red de apoyo." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Revisa los datos de red de apoyo." }, { status: 400 });

  const { data: assignment } = await supabase.schema("oltp_resiliencia").from("terapeuta_estudiante")
    .select("id_asignacion").eq("id_terapeuta", profile.id_terapeuta)
    .eq("id_estudiante", parsed.data.id_estudiante).eq("activo", true).maybeSingle();
  if (!assignment) return NextResponse.json({ error: "El estudiante no pertenece a tu cartera asignada." }, { status: 403 });

  const { data, error } = await supabase.schema("oltp_resiliencia").from("evaluacion_red_apoyo").upsert({
    ...parsed.data,
    id_terapeuta: profile.id_terapeuta,
  }, { onConflict: "id_estudiante,fecha" })
    .select("id_evaluacion_red, fecha, red_apoyo_activa, contactos_activos, interacciones_sociales").single();
  if (error) return NextResponse.json({ error: "No se pudo guardar la valoración de red." }, { status: 400 });

  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ evaluation: data, datamartRefreshed }, { status: 201 });
}
