import { NextResponse } from "next/server";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { todayInPeru } from "@/lib/dates";
import { sendEmailJsTestNotification, type EmailJsNotificationStatus } from "@/lib/email/emailjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type StudentRow = {
  id_estudiante: number;
  codigo_universitario: string;
  nombre: string;
  terapeuta: string;
};

type SessionRow = {
  fecha_peru: string;
  hora_peru: string;
  terapeuta: string;
  sala: string;
  modalidad: string;
};

type GoalRow = { fecha_objetivo: string };
type SummaryRow = {
  dias_registrados: number;
  metas_cumplidas: number;
  metas_proximas: number;
  metas_activas: number;
};

const syntheticStudentCode = /^SYN-2026-\d{3,}$/;

export async function POST(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }
  if (
    app.backend !== "azure" ||
    app.profile.rol !== "terapeuta" ||
    !app.profile.id_terapeuta ||
    app.profile.isDemo !== true
  ) {
    return NextResponse.json(
      { error: "La simulación está disponible únicamente para perfiles sintéticos de terapeuta en Azure." },
      { status: 403 },
    );
  }

  let body: { studentId?: unknown };
  try {
    body = await request.json() as { studentId?: unknown };
  } catch {
    return NextResponse.json({ error: "Selecciona un estudiante válido." }, { status: 400 });
  }
  const studentId = Number(body.studentId);
  if (!Number.isSafeInteger(studentId) || studentId <= 0) {
    return NextResponse.json({ error: "Selecciona un estudiante de tu cartera." }, { status: 400 });
  }

  try {
    const today = todayInPeru();
    const studentResult = await app.pool.request()
      .input("therapistId", sql.Int, app.profile.id_terapeuta)
      .input("studentId", sql.Int, studentId)
      .input("today", sql.Date, new Date(today + "T12:00:00.000Z"))
      .query<StudentRow>([
        "SELECT TOP (1) e.id_estudiante, e.codigo_universitario, e.nombre, t.nombre AS terapeuta",
        "FROM oltp_resiliencia.terapeuta_estudiante AS a",
        "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante=a.id_estudiante",
        "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta=a.id_terapeuta",
        "WHERE a.id_terapeuta=@therapistId AND e.id_estudiante=@studentId",
        "AND e.codigo_universitario LIKE 'SYN-2026-%' AND e.activo=1 AND t.activo=1",
        "AND a.activo=1 AND a.fecha_inicio<=@today",
        "AND (a.fecha_fin IS NULL OR a.fecha_fin>=@today)",
        "ORDER BY a.fecha_inicio DESC;",
      ].join(" "));

    const student = studentResult.recordset[0];
    if (!student || !syntheticStudentCode.test(student.codigo_universitario)) {
      return NextResponse.json(
        { error: "El estudiante seleccionado no es un perfil sintético activo asignado a tu cartera." },
        { status: 404 },
      );
    }

    const [sessionResult, summaryResult, goalResult] = await Promise.all([
      app.pool.request()
        .input("studentId", sql.Int, student.id_estudiante)
        .query<SessionRow>([
          "SELECT TOP (1)",
          "CONVERT(NVARCHAR(10),DATEADD(HOUR,-5,s.fecha_hora_inicio),23) AS fecha_peru,",
          "CONVERT(NVARCHAR(5),DATEADD(HOUR,-5,s.fecha_hora_inicio),108) AS hora_peru,",
          "t.nombre AS terapeuta, sala.nombre_sala AS sala, sala.modalidad",
          "FROM oltp_resiliencia.sesion_terapia AS s",
          "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta=s.id_terapeuta",
          "INNER JOIN oltp_resiliencia.sala_terapia AS sala ON sala.id_sala=s.id_sala",
          "WHERE s.id_estudiante=@studentId AND s.estado=N'Programada'",
          "AND s.fecha_hora_inicio>SYSUTCDATETIME()",
          "ORDER BY s.fecha_hora_inicio ASC;",
        ].join(" ")),
      app.pool.request()
        .input("studentId", sql.Int, student.id_estudiante)
        .input("today", sql.Date, new Date(today + "T12:00:00.000Z"))
        .query<SummaryRow>([
          "SELECT",
          "(SELECT COUNT(DISTINCT CONVERT(DATE,rd.fecha))",
          " FROM oltp_resiliencia.registro_diario AS rd",
          " WHERE rd.id_estudiante=@studentId",
          " AND rd.fecha>=DATEADD(DAY,-6,@today) AND rd.fecha<DATEADD(DAY,1,@today)) AS dias_registrados,",
          "(SELECT COUNT(DISTINCT rm.id_meta)",
          " FROM oltp_resiliencia.registro_meta AS rm",
          " INNER JOIN oltp_resiliencia.meta_personal AS mp ON mp.id_meta=rm.id_meta",
          " WHERE mp.id_estudiante=@studentId AND rm.fecha>=DATEADD(DAY,-6,@today)",
          " AND rm.fecha<DATEADD(DAY,1,@today) AND rm.estado=N'Cumplida') AS metas_cumplidas,",
          "(SELECT COUNT(*) FROM oltp_resiliencia.meta_personal AS m",
          " OUTER APPLY (SELECT TOP (1) rm.estado FROM oltp_resiliencia.registro_meta AS rm",
          "   WHERE rm.id_meta=m.id_meta ORDER BY rm.fecha DESC, rm.id_registro_meta DESC) AS estado_actual",
          " WHERE m.id_estudiante=@studentId AND m.activa=1 AND m.fecha_objetivo>=@today",
          " AND m.fecha_objetivo<=DATEADD(DAY,3,@today)",
          " AND ISNULL(estado_actual.estado,N'Pendiente')<>N'Cumplida') AS metas_proximas,",
          "(SELECT COUNT(*) FROM oltp_resiliencia.meta_personal AS m",
          " OUTER APPLY (SELECT TOP (1) rm.estado FROM oltp_resiliencia.registro_meta AS rm",
          "   WHERE rm.id_meta=m.id_meta ORDER BY rm.fecha DESC, rm.id_registro_meta DESC) AS estado_actual",
          " WHERE m.id_estudiante=@studentId AND m.activa=1",
          " AND ISNULL(estado_actual.estado,N'Pendiente')<>N'Cumplida') AS metas_activas;",
        ].join(" ")),
      app.pool.request()
        .input("studentId", sql.Int, student.id_estudiante)
        .input("today", sql.Date, new Date(today + "T12:00:00.000Z"))
        .query<GoalRow>([
          "SELECT TOP (1) CONVERT(NVARCHAR(10),m.fecha_objetivo,23) AS fecha_objetivo",
          "FROM oltp_resiliencia.meta_personal AS m",
          "OUTER APPLY (SELECT TOP (1) rm.estado FROM oltp_resiliencia.registro_meta AS rm",
          " WHERE rm.id_meta=m.id_meta ORDER BY rm.fecha DESC, rm.id_registro_meta DESC) AS estado_actual",
          "WHERE m.id_estudiante=@studentId AND m.activa=1",
          "AND m.fecha_objetivo>=@today AND m.fecha_objetivo<=DATEADD(DAY,3,@today)",
          "AND ISNULL(estado_actual.estado,N'Pendiente')<>N'Cumplida'",
          "ORDER BY m.fecha_objetivo ASC, m.id_meta ASC;",
        ].join(" ")),
    ]);

    const session = sessionResult.recordset[0];
    const summary = summaryResult.recordset[0] ?? {
      dias_registrados: 0,
      metas_cumplidas: 0,
      metas_proximas: 0,
      metas_activas: 0,
    };
    const goal = goalResult.recordset[0];
    const profileLabel = student.nombre + " (" + student.codigo_universitario + ")";
    const sessionMessage = session
      ? `Tu próxima sesión registrada está programada para el ${session.fecha_peru} a las ${session.hora_peru} (hora de Perú), con ${session.terapeuta}, en ${session.sala} (${session.modalidad}). Puedes consultar los detalles en tu portal.`
      : "Este correo muestra cómo sería un recordatorio de sesión. Consulta tu agenda en el portal para revisar si tienes una próxima sesión programada.";
    const goalMessage = goal
      ? `Tienes una meta activa con fecha objetivo próxima: ${goal.fecha_objetivo}. Tu perfil registra ${summary.metas_activas} meta(s) activa(s) y ${summary.metas_proximas} con fecha próxima. Puedes revisar su avance sin compartir detalles personales desde «Mis metas».`
      : `Tu perfil registra ${summary.metas_activas} meta(s) activa(s). Este correo muestra cómo sería un recordatorio; ingresa a «Mis metas» para revisar sus fechas objetivo.`;
    const weeklyMessage = `Durante los últimos siete días registraste actividad en ${summary.dias_registrados} día(s) y marcaste ${summary.metas_cumplidas} meta(s) como cumplida(s). Actualmente tienes ${summary.metas_activas} meta(s) activa(s), de las cuales ${summary.metas_proximas} tienen una fecha objetivo próxima. Puedes consultar el detalle desde tu portal. Este resumen es descriptivo y no constituye una evaluación ni un diagnóstico.`;
    const demoNote = " Este mensaje fue enviado manualmente como parte de la demostración de ResiliaUNT; no significa que se haya activado un horario automático.";
    const profileNote = `Perfil sintético seleccionado para esta demostración: ${profileLabel}. `;

    const messages = [
      {
        key: "recordatorio_sesion",
        label: "Recordatorio de próxima sesión",
        subject: "Recordatorio de sesión · ResiliaUNT",
        title: "Tu próxima sesión",
        message: `Hola, ${student.nombre}. ${profileNote}${sessionMessage}${demoNote}`,
      },
      {
        key: "recordatorio_registro_diario",
        label: "Recordatorio de registro diario",
        subject: "Recordatorio de seguimiento diario · ResiliaUNT",
        title: "Recuerda tu registro diario",
        message: `Hola, ${student.nombre}. ${profileNote}En los últimos siete días tu perfil registra actividad en ${summary.dias_registrados} día(s). Te invitamos a mantener actualizado tu registro diario de hábitos y seguimiento personal. Si ya registraste tu actividad, puedes ignorar este mensaje.${demoNote}`,
      },
      {
        key: "resumen_semanal",
        label: "Resumen semanal",
        subject: "Tu resumen de seguimiento · ResiliaUNT",
        title: "Tu resumen de seguimiento",
        message: `Hola, ${student.nombre}. ${profileNote}${weeklyMessage}${demoNote}`,
      },
      {
        key: "recordatorio_meta",
        label: "Recordatorio de meta",
        subject: "Recordatorio de meta personal · ResiliaUNT",
        title: "Revisa tus metas personales",
        message: `Hola, ${student.nombre}. ${profileNote}${goalMessage}${demoNote}`,
      },
    ];

    const notifications: Array<{ key: string; label: string; status: EmailJsNotificationStatus }> = [];
    for (let index = 0; index < messages.length; index += 1) {
      const item = messages[index];
      const status = await sendEmailJsTestNotification({
        subject: item.subject,
        title: item.title,
        message: item.message,
        notification_type: item.key,
      });
      notifications.push({ key: item.key, label: item.label, status });
      if (index < messages.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1_100));
      }
    }

    const sent = notifications.filter((item) => item.status === "sent").length;
    return NextResponse.json(
      {
        ok: sent === messages.length,
        student: profileLabel,
        sent,
        total: messages.length,
        notifications,
        message: sent === messages.length
          ? "EmailJS aceptó los cuatro correos para el perfil seleccionado. Comprueba el buzón de pruebas."
          : `Se intentaron los cuatro envíos; EmailJS aceptó ${sent} de ${messages.length}. Revisa el estado de cada mensaje.`,
      },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    console.error(
      "[demo-email] No se pudieron generar los correos de demostración:",
      error instanceof Error ? error.name : "unknown_error",
    );
    return NextResponse.json(
      { error: "No se pudieron preparar los correos de demostración. Revisa la conexión y la configuración de EmailJS." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
