import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import sql from "mssql";
import { refreshDataMart } from "@/lib/supabase/admin";
import { todayInPeru } from "@/lib/dates";

export const dynamic = "force-dynamic";

const habitSchema = z.object({
  id_habito: z.coerce.number().int().positive(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  intensidad: z.enum(["Alta", "Media", "Baja"]),
  completado: z.boolean(),
});

export async function GET(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "estudiante" || !app.profile.id_estudiante) {
      return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });
    }
    const url = new URL(request.url);
    const date = url.searchParams.get("fecha") || todayInPeru();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ error: "Fecha inválida." }, { status: 400 });
    }
    try {
      const pool = await getAzureSqlPool();
      const [habits, records] = await Promise.all([
        pool.request().query<{
          id_habito: number; nombre: string; categoria: string;
        }>(`
          SELECT id_habito, nombre, categoria
          FROM oltp_resiliencia.habito
          WHERE activo = 1 AND codigo_habito LIKE 'SYN-HAB-%'
          ORDER BY nombre;
        `),
        pool.request()
          .input("studentId", sql.Int, app.profile.id_estudiante)
          .input("date", sql.Date, new Date(date + "T12:00:00.000Z"))
          .query<{
            id_registro_habito: number; id_habito: number; fecha: string;
            intensidad: string; completado: boolean;
          }>(`
            SELECT id_registro AS id_registro_habito, id_habito, fecha,
                   intensidad, habito_completado AS completado
            FROM oltp_resiliencia.registro_diario
            WHERE id_estudiante = @studentId AND fecha = @date
              AND id_habito IS NOT NULL;
          `),
      ]);
      return NextResponse.json({ habits: habits.recordset, records: records.recordset, date }, {
        headers: { "Cache-Control": "no-store, private" },
      });
    } catch (error) {
      console.error("Error consultando hábitos en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudieron cargar los hábitos." }, { status: 503 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "estudiante" || !profile.id_estudiante) return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });

  const url = new URL(request.url);
  const date = url.searchParams.get("fecha") || todayInPeru();
  let habitQuery = supabase.schema("oltp_resiliencia").from("habito")
    .select("id_habito, nombre, categoria").eq("activo", true).order("nombre");
  if (profile.isDemo) habitQuery = habitQuery.like("codigo_habito", "DEMO-HAB-%");
  const [habitsResult, recordsResult] = await Promise.all([
    habitQuery,
    supabase.schema("oltp_resiliencia").from("registro_habito").select("id_registro_habito, id_habito, fecha, intensidad, completado").eq("id_estudiante", profile.id_estudiante).eq("fecha", date)
      .order("created_at", { ascending: false })
      .order("id_registro_habito", { ascending: false })
      .limit(1),
  ]);
  if (habitsResult.error || recordsResult.error) return NextResponse.json({ error: "No se pudieron cargar los hábitos." }, { status: 500 });
  return NextResponse.json({ habits: habitsResult.data ?? [], records: recordsResult.data ?? [], date });
}

export async function POST(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (app.profile.rol !== "estudiante" || !app.profile.id_estudiante) {
      return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });
    }
    const parsed = habitSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Datos de hábito inválidos." }, { status: 400 });
    try {
      const pool = await getAzureSqlPool();
      const result = await pool.request()
        .input("studentId", sql.Int, app.profile.id_estudiante)
        .input("habitId", sql.Int, parsed.data.id_habito)
        .input("date", sql.Date, new Date(parsed.data.fecha + "T12:00:00.000Z"))
        .input("intensity", sql.NVarChar(20), parsed.data.intensidad)
        .input("completed", sql.Bit, parsed.data.completado)
        .query<{
          id_registro_habito: number; id_habito: number; fecha: string;
          intensidad: string; completado: boolean;
        }>(`
          IF NOT EXISTS (
            SELECT 1 FROM oltp_resiliencia.habito
            WHERE id_habito = @habitId AND activo = 1
              AND codigo_habito LIKE 'SYN-HAB-%'
          )
            THROW 51040, 'El hábito no pertenece al catálogo sintético activo.', 1;

          MERGE oltp_resiliencia.registro_diario WITH (HOLDLOCK) AS target
          USING (SELECT @studentId AS id_estudiante, @date AS fecha) AS source
             ON target.id_estudiante = source.id_estudiante
            AND target.fecha = source.fecha
          WHEN MATCHED THEN
            UPDATE SET id_habito = @habitId, intensidad = @intensity,
                       dias_registrados = 1, habito_completado = @completed
          WHEN NOT MATCHED THEN
            INSERT (id_estudiante, fecha, id_habito, intensidad,
                    dias_registrados, habito_completado)
            VALUES (@studentId, @date, @habitId, @intensity, 1, @completed)
          OUTPUT INSERTED.id_registro AS id_registro_habito,
                 INSERTED.id_habito, INSERTED.fecha, INSERTED.intensidad,
                 INSERTED.habito_completado AS completado;
        `);
      return NextResponse.json({ record: result.recordset[0], datamartRefreshed: false }, { status: 201 });
    } catch (error) {
      console.error("Error guardando hábito en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo guardar el hábito. Verifica que se instaló la extensión de Azure para la aplicación." }, { status: 400 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (profile?.rol !== "estudiante" || !profile.id_estudiante) return NextResponse.json({ error: "Módulo exclusivo para estudiantes." }, { status: 403 });

  const parsed = habitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos de hábito inválidos." }, { status: 400 });

  if (profile.isDemo) {
    const { data: demoHabit } = await supabase.schema("oltp_resiliencia").from("habito")
      .select("id_habito").eq("id_habito", parsed.data.id_habito)
      .like("codigo_habito", "DEMO-HAB-%").eq("activo", true).maybeSingle();
    if (!demoHabit) return NextResponse.json({ error: "El hábito no pertenece al catálogo de demostración." }, { status: 403 });
  }

  const payload = { ...parsed.data, id_estudiante: profile.id_estudiante };

  // Un único hábito por estudiante y fecha también en el backend Supabase.
  // Si ya hay filas históricas duplicadas, se actualiza la más reciente sin borrar el historial.
  const { data: existing, error: existingError } = await supabase.schema("oltp_resiliencia")
    .from("registro_habito")
    .select("id_registro_habito")
    .eq("id_estudiante", profile.id_estudiante)
    .eq("fecha", parsed.data.fecha)
    .order("created_at", { ascending: false })
    .order("id_registro_habito", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    return NextResponse.json({ error: "No se pudo comprobar el registro diario existente." }, { status: 400 });
  }

  const result = existing
    ? await supabase.schema("oltp_resiliencia").from("registro_habito")
        .update({
          id_habito: parsed.data.id_habito,
          intensidad: parsed.data.intensidad,
          completado: parsed.data.completado,
        })
        .eq("id_registro_habito", existing.id_registro_habito)
        .select("id_registro_habito, id_habito, fecha, intensidad, completado")
        .single()
    : await supabase.schema("oltp_resiliencia").from("registro_habito")
        .insert(payload)
        .select("id_registro_habito, id_habito, fecha, intensidad, completado")
        .single();

  if (result.error) {
    return NextResponse.json({ error: "No se pudo guardar el registro. Verifica el catálogo y la configuración RLS." }, { status: 400 });
  }

  const datamartRefreshed = await refreshDataMart();
  return NextResponse.json({ record: result.data, datamartRefreshed }, { status: 201 });
}
