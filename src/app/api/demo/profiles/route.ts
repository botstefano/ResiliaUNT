import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import sql from "mssql";
import { getAzureSqlPool } from "@/lib/azure-sql/client";


export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.DEMO_MODE_ENABLED !== "true") {
    return NextResponse.json({ error: "El modo de demostración está deshabilitado." }, { status: 404 });
  }

  if (process.env.AZURE_SQL_APP_ENABLED === "true") {
    try {
      const pool = await getAzureSqlPool();
      const [students, therapists] = await Promise.all([
        pool.request().query<{
          id_estudiante: number; codigo_universitario: string; nombre_visible: string;
          ciclo_academico: number | null; turno: string | null;
        }>(`
          SELECT TOP (250)
            id_estudiante, codigo_universitario, nombre AS nombre_visible,
            ciclo_academico, turno
          FROM oltp_resiliencia.estudiante
          WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo = 1
          ORDER BY codigo_universitario;
        `),
        pool.request().query<{
          id_terapeuta: number; codigo_terapeuta: string; nombre: string; especialidad: string | null;
        }>(`
          SELECT TOP (20) id_terapeuta, codigo_terapeuta, nombre, especialidad
          FROM oltp_resiliencia.terapeuta
          WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo = 1
          ORDER BY codigo_terapeuta;
        `),
      ]);
      return NextResponse.json({
        students: students.recordset,
        therapists: therapists.recordset,
      }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Error consultando perfiles sintéticos en Azure SQL:", error);
      return NextResponse.json({ error: "No se pudieron cargar los perfiles sintéticos de Azure SQL." }, { status: 503 });
    }
  }

  try {
    const supabase = createSupabaseAdminClient();
    const [students, therapists] = await Promise.all([
      supabase.schema("oltp_resiliencia").from("estudiante")
        .select("id_estudiante, codigo_universitario, nombre_visible, ciclo_academico, turno")
        .like("codigo_universitario", "DEMO-%").eq("activo", true)
        .order("codigo_universitario").limit(250),
      supabase.schema("oltp_resiliencia").from("terapeuta")
        .select("id_terapeuta, codigo_terapeuta, nombre, especialidad")
        .like("codigo_terapeuta", "DEMO-%").eq("activo", true)
        .order("codigo_terapeuta").limit(20),
    ]);

    if (students.error || therapists.error) {
      // El detalle queda únicamente en los logs privados de Render.
      console.error("Error consultando perfiles sintéticos:", {
        students: students.error ? {
          code: students.error.code,
          message: students.error.message,
          details: students.error.details,
          hint: students.error.hint,
        } : null,
        therapists: therapists.error ? {
          code: therapists.error.code,
          message: therapists.error.message,
          details: therapists.error.details,
          hint: therapists.error.hint,
        } : null,
      });
      return NextResponse.json({ error: "No se pudieron cargar los perfiles sintéticos." }, { status: 500 });
    }
    return NextResponse.json({ students: students.data ?? [], therapists: therapists.data ?? [] }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Error cargando perfiles demo:", error);
    return NextResponse.json({ error: "El modo demo no está configurado en el servidor." }, { status: 503 });
  }
}
