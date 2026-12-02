import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth/context";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { isAzureStudentAssigned } from "@/lib/azure-sql/access";
import sql from "mssql";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend === "azure") {
    if (!["terapeuta", "administrador"].includes(app.profile.rol)) {
      return NextResponse.json({ error: "Acceso exclusivo para terapeuta o administrador." }, { status: 403 });
    }
    const studentId = Number(params.id);
    if (!Number.isSafeInteger(studentId) || studentId <= 0) {
      return NextResponse.json({ error: "Identificador de estudiante inválido." }, { status: 400 });
    }
    try {
      const pool = await getAzureSqlPool();
      if (app.profile.rol === "terapeuta") {
        if (!app.profile.id_terapeuta) return NextResponse.json({ error: "Perfil profesional incompleto." }, { status: 403 });
        const assigned = await isAzureStudentAssigned(pool, app.profile.id_terapeuta, studentId);
        if (!assigned) return NextResponse.json({ error: "No tienes acceso al estudiante solicitado." }, { status: 403 });
      }

      const studentResult = await pool.request()
        .input("studentId", sql.Int, studentId)
        .query<{
          id_estudiante: number; codigo_universitario: string; nombre_visible: string;
          ciclo_academico: number | null; turno: string | null;
        }>(`
          SELECT id_estudiante, codigo_universitario, nombre AS nombre_visible,
                 ciclo_academico, turno
          FROM oltp_resiliencia.estudiante
          WHERE id_estudiante = @studentId AND activo = 1;
        `);
      const student = studentResult.recordset[0];
      if (!student) return NextResponse.json({ error: "No se encontró el estudiante o no tienes acceso." }, { status: 404 });

      const makeRequest = () => pool.request().input("studentId", sql.Int, studentId);
      const [clinical, brs, ptgi, habits, goals, networks, sessions] = await Promise.all([
        makeRequest().query(`
          SELECT TOP (24) fecha, pensamientos_intrusivos, periodo_referencia_dias
          FROM oltp_resiliencia.evaluacion_clinica
          WHERE id_estudiante = @studentId
          ORDER BY fecha DESC, id_evaluacion DESC;
        `),
        makeRequest().query(`
          SELECT TOP (24)
            b.id_evaluacion_brs, b.fecha, b.puntaje_brs_promedio,
            b.estado_evaluacion, b.consentimiento_registrado,
            i.version_instrumento,
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_brs AS d
             WHERE d.id_evaluacion_brs = b.id_evaluacion_brs) AS respuestas
          FROM oltp_resiliencia.evaluacion_resiliencia AS b
          INNER JOIN oltp_resiliencia.instrumento_evaluacion AS i
            ON i.id_instrumento = b.id_instrumento
          WHERE b.id_estudiante = @studentId
            AND b.estado_evaluacion IN (N'Completa', N'Validada')
            AND b.consentimiento_registrado = 1
            AND b.puntaje_brs_promedio IS NOT NULL
          ORDER BY b.fecha DESC, b.id_evaluacion_brs DESC;
        `),
        makeRequest().query(`
          SELECT TOP (24)
            c.id_evaluacion_cpt, c.fecha, c.puntaje_total_cpt,
            c.estado_evaluacion, c.consentimiento_registrado,
            c.id_terapeuta, i.version_instrumento,
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_ptgi AS d
             WHERE d.id_evaluacion_cpt = c.id_evaluacion_cpt) AS respuestas
          FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico AS c
          INNER JOIN oltp_resiliencia.instrumento_evaluacion AS i
            ON i.id_instrumento = c.id_instrumento
          WHERE c.id_estudiante = @studentId
            AND (
              c.estado_evaluacion IN (N'Completa', N'Validada')
              OR (c.estado_evaluacion = N'Incompleta' AND c.id_terapeuta IS NOT NULL)
            )
          ORDER BY c.fecha DESC, c.id_evaluacion_cpt DESC;
        `),
        makeRequest().query(`
          SELECT TOP (60) r.fecha, h.nombre AS nombre_habito,
                 r.intensidad, r.completado
          FROM oltp_resiliencia.registro_habito AS r
          INNER JOIN oltp_resiliencia.habito AS h ON h.id_habito = r.id_habito
          WHERE r.id_estudiante = @studentId
          ORDER BY r.fecha DESC, r.id_registro_habito DESC;
        `),
        makeRequest().query(`
          SELECT m.id_meta, m.categoria, m.descripcion, m.fecha_objetivo,
                 latest.estado AS ultimo_estado, latest.fecha AS fecha_estado
          FROM oltp_resiliencia.meta_personal AS m
          OUTER APPLY (
            SELECT TOP (1) rm.estado, rm.fecha
            FROM oltp_resiliencia.registro_meta AS rm
            WHERE rm.id_meta = m.id_meta
            ORDER BY rm.fecha DESC, rm.id_registro_meta DESC
          ) AS latest
          WHERE m.id_estudiante = @studentId AND m.activa = 1
          ORDER BY m.fecha_creacion DESC, m.id_meta DESC;
        `),
        makeRequest().query(`
          SELECT TOP (24) fecha, red_apoyo AS nivel_apoyo,
                 contactos_activos, interacciones_sociales
          FROM oltp_resiliencia.registro_diario
          WHERE id_estudiante = @studentId AND red_apoyo IS NOT NULL
          ORDER BY fecha DESC, id_registro DESC;
        `),
        makeRequest().query(`
          SELECT TOP (20) s.fecha_hora_inicio AS inicio, s.estado,
                 CASE WHEN room.modalidad = N'Virtual' THEN N'Virtual' ELSE N'Presencial' END AS modalidad
          FROM oltp_resiliencia.sesion_terapia AS s
          INNER JOIN oltp_resiliencia.sala_terapia AS room ON room.id_sala = s.id_sala
          WHERE s.id_estudiante = @studentId
          ORDER BY s.fecha_hora_inicio DESC;
        `),
      ]);

      return NextResponse.json({
        student,
        evaluations: clinical.recordset,
        brs: brs.recordset,
        brsAssessments: brs.recordset,
        ptgiAssessments: ptgi.recordset,
        habits: habits.recordset,
        goals: goals.recordset.map((goal) => ({
          ...goal,
          ultimo_estado: goal.ultimo_estado ?? "Pendiente",
        })),
        networks: networks.recordset,
        sessions: sessions.recordset,
      }, { headers: { "Cache-Control": "no-store, private" } });
    } catch (error) {
      console.error("Error cargando Perfil 360 desde Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo recuperar el historial del estudiante." }, { status: 503 });
    }
  }

  const { supabase, user, profile } = await getAuthContext();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!profile || !["terapeuta", "administrador"].includes(profile.rol)) {
    return NextResponse.json({ error: "Acceso exclusivo para terapeuta o administrador." }, { status: 403 });
  }

  const studentId = Number(params.id);
  if (!Number.isSafeInteger(studentId) || studentId <= 0) {
    return NextResponse.json({ error: "Identificador de estudiante inválido." }, { status: 400 });
  }

  if (profile.rol === "terapeuta") {
    if (!profile.id_terapeuta) return NextResponse.json({ error: "Perfil profesional incompleto." }, { status: 403 });
    const { data: assignment } = await supabase.schema("oltp_resiliencia").from("terapeuta_estudiante")
      .select("id_asignacion")
      .eq("id_terapeuta", profile.id_terapeuta)
      .eq("id_estudiante", studentId)
      .eq("activo", true)
      .maybeSingle();
    if (!assignment) return NextResponse.json({ error: "No tienes acceso al estudiante solicitado." }, { status: 403 });
  }

  const { data: student, error: studentError } = await supabase.schema("oltp_resiliencia").from("estudiante")
    .select("id_estudiante, codigo_universitario, nombre_visible, ciclo_academico, turno")
    .eq("id_estudiante", studentId).maybeSingle();
  if (studentError || !student) return NextResponse.json({ error: "No se encontró el estudiante o no tienes acceso." }, { status: 404 });

  const [clinical, habits, goals, networks, sessions, habitCatalog] = await Promise.all([
    supabase.schema("oltp_resiliencia").from("evaluacion_clinica").select("fecha, indice_resiliencia, pensamientos_intrusivos, periodo_referencia_dias, cantidad_sesiones").eq("id_estudiante", studentId).order("fecha", { ascending: false }).limit(24),
    supabase.schema("oltp_resiliencia").from("registro_habito").select("fecha, id_habito, intensidad, completado").eq("id_estudiante", studentId).order("fecha", { ascending: false }).limit(60),
    supabase.schema("oltp_resiliencia").from("meta_personal").select("id_meta, categoria, descripcion, fecha_objetivo, activa").eq("id_estudiante", studentId).eq("activa", true).order("fecha_creacion", { ascending: false }),
    supabase.schema("oltp_resiliencia").from("evaluacion_red_apoyo").select("fecha, red_apoyo_activa, contactos_activos, interacciones_sociales, periodo_referencia_dias").eq("id_estudiante", studentId).order("fecha", { ascending: false }).limit(24),
    supabase.schema("oltp_resiliencia").from("sesion_terapia").select("inicio, estado, modalidad").eq("id_estudiante", studentId).order("inicio", { ascending: false }).limit(20),
    supabase.schema("oltp_resiliencia").from("habito").select("id_habito, nombre").eq("activo", true),
  ]);

  if ([clinical, habits, goals, networks, sessions, habitCatalog].some((result) => result.error)) {
    return NextResponse.json({ error: "No se pudo recuperar el historial estructurado." }, { status: 500 });
  }

  const goalIds = (goals.data ?? []).map((goal) => goal.id_meta);
  let goalRecords: Array<{ id_meta: number; fecha: string; estado: string }> = [];
  if (goalIds.length) {
    const result = await supabase.schema("oltp_resiliencia").from("registro_meta").select("id_meta, fecha, estado")
      .in("id_meta", goalIds).order("fecha", { ascending: false });
    if (result.error) return NextResponse.json({ error: "No se pudo consultar el historial de metas." }, { status: 500 });
    goalRecords = result.data ?? [];
  }

  const latestGoal = new Map<number, { fecha: string; estado: string }>();
  goalRecords.forEach((row) => { if (!latestGoal.has(row.id_meta)) latestGoal.set(row.id_meta, { fecha: row.fecha, estado: row.estado }); });
  const habitsById = new Map((habitCatalog.data ?? []).map((habit) => [habit.id_habito, habit.nombre]));

  return NextResponse.json({
    student,
    evaluations: clinical.data ?? [],
    habits: (habits.data ?? []).map((row) => ({ ...row, nombre_habito: habitsById.get(row.id_habito) ?? "Hábito" })),
    goals: (goals.data ?? []).map((goal) => ({ ...goal, ultimo_estado: latestGoal.get(goal.id_meta)?.estado ?? "Pendiente", fecha_estado: latestGoal.get(goal.id_meta)?.fecha ?? null })),
    networks: networks.data ?? [],
    sessions: sessions.data ?? [],
  });
}
