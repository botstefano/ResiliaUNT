import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { getAzureVisibleStudentIds, bindIntegerList } from "@/lib/azure-sql/access";
import sql from "mssql";

export const dynamic = "force-dynamic";

export async function GET() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (!["terapeuta", "administrador"].includes(app.profile.rol)) {
      return NextResponse.json({ error: "Acceso exclusivo para terapeuta o administrador." }, { status: 403 });
    }
    try {
      const pool = await getAzureSqlPool();
      const ids = await getAzureVisibleStudentIds(pool, app.profile);
      if (!ids.length) {
        const rooms = await pool.request().query(`
          SELECT id_sala, codigo_sala, nombre_sala, pabellon, modalidad
          FROM oltp_resiliencia.sala_terapia ORDER BY nombre_sala;
        `);
        return NextResponse.json({ students: [], rooms: rooms.recordset });
      }
      const studentsRequest = pool.request();
      const studentList = bindIntegerList(studentsRequest, "student", ids);
      const [students, rooms] = await Promise.all([
        studentsRequest.query(`
          SELECT id_estudiante, codigo_universitario, nombre AS nombre_visible,
                 ciclo_academico, turno
          FROM oltp_resiliencia.estudiante
          WHERE activo = 1 AND id_estudiante IN ${studentList}
          ORDER BY nombre;
        `),
        pool.request().query(`
          SELECT id_sala, codigo_sala, nombre_sala, pabellon, modalidad
          FROM oltp_resiliencia.sala_terapia
          ORDER BY nombre_sala;
        `),
      ]);
      return NextResponse.json({ students: students.recordset, rooms: rooms.recordset }, {
        headers: { "Cache-Control": "no-store, private" },
      });
    } catch (error) {
      console.error("Error consultando cartera Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo cargar la cartera profesional." }, { status: 503 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!profile || !["terapeuta", "administrador"].includes(profile.rol)) return NextResponse.json({ error: "Acceso exclusivo para terapeuta o administrador." }, { status: 403 });

  let allowedStudentIds: number[] | null = null;
  if (profile.rol === "terapeuta") {
    if (!profile.id_terapeuta) return NextResponse.json({ error: "Perfil profesional incompleto." }, { status: 403 });
    const { data: assignments, error: assignmentError } = await supabase.schema("oltp_resiliencia")
      .from("terapeuta_estudiante").select("id_estudiante")
      .eq("id_terapeuta", profile.id_terapeuta).eq("activo", true);
    if (assignmentError) return NextResponse.json({ error: "No se pudo consultar la cartera asignada." }, { status: 500 });
    allowedStudentIds = [...new Set((assignments ?? []).map((row) => Number(row.id_estudiante)))];
  }

  let studentQuery = supabase.schema("oltp_resiliencia").from("estudiante")
    .select("id_estudiante, codigo_universitario, nombre_visible, ciclo_academico, turno")
    .eq("activo", true).order("nombre_visible");
  if (allowedStudentIds !== null) studentQuery = studentQuery.in("id_estudiante", allowedStudentIds.length ? allowedStudentIds : [0]);

  const [studentsResult, roomsResult] = await Promise.all([
    studentQuery,
    supabase.schema("oltp_resiliencia").from("sala_terapia")
      .select("id_sala, codigo_sala, nombre_sala, pabellon, modalidad")
      .eq("activo", true).order("nombre_sala"),
  ]);
  if (studentsResult.error || roomsResult.error) return NextResponse.json({ error: "No se pudo cargar la cartera o las salas." }, { status: 500 });
  return NextResponse.json({ students: studentsResult.data ?? [], rooms: roomsResult.data ?? [] });
}
