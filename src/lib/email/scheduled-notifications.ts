import "server-only";

import sql, { type ConnectionPool } from "mssql";
import { sendEmailJsTestNotification } from "@/lib/email/emailjs";

type LocalClock = {
  fecha_peru: string;
  hora_peru: number;
  dia_semana_peru: number;
};

type TestStudent = {
  id_estudiante: number;
  codigo_universitario: string;
  nombre: string;
};

type SessionReminder = {
  id_sesion: number;
  fecha_inicio_key: string;
  estudiante: string;
  terapeuta: string;
  sala: string;
  modalidad: string;
  fecha_peru: string;
  hora_peru: string;
};

type WeeklySummary = {
  dias_registrados: number;
  habitos_registrados: number;
  metas_cumplidas: number;
  metas_proximas: number;
  proxima_sesion_fecha: string | null;
  proxima_sesion_hora: string | null;
  proxima_sesion_terapeuta: string | null;
  proxima_sesion_sala: string | null;
  proxima_sesion_modalidad: string | null;
};

type NotificationKind =
  | "recordatorio_sesion"
  | "recordatorio_registro_diario"
  | "resumen_semanal"
  | "recordatorio_meta";

type NotificationCounts = {
  enviados: number;
  omitidos: number;
  errores: number;
};

export type ScheduledEmailRunResult = {
  perfil_prueba: string;
  fecha_peru: string;
  recordatorio_sesion: NotificationCounts;
  recordatorio_registro_diario: NotificationCounts;
  resumen_semanal: NotificationCounts;
  recordatorio_meta: NotificationCounts;
};

type NotificationMessage = {
  eventKey: string;
  studentId: number;
  kind: NotificationKind;
  subject: string;
  title: string;
  message: string;
};

function emptyCounts(): NotificationCounts {
  return { enviados: 0, omitidos: 0, errores: 0 };
}

function dateParam(value: string): Date {
  return new Date(value + "T00:00:00.000Z");
}

function addDays(date: string, amount: number): string {
  const value = dateParam(date);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function incrementCounts(counts: NotificationCounts, status: "sent" | "skipped" | "failed") {
  if (status === "sent") counts.enviados += 1;
  else if (status === "skipped") counts.omitidos += 1;
  else counts.errores += 1;
}

async function claimNotification(
  pool: ConnectionPool,
  item: NotificationMessage,
): Promise<boolean> {
  const result = await pool.request()
    .input("eventKey", sql.NVarChar(190), item.eventKey)
    .input("studentId", sql.Int, item.studentId)
    .input("kind", sql.NVarChar(50), item.kind)
    .query<{ claimed: number }>([
      "SET XACT_ABORT ON;",
      "BEGIN TRANSACTION;",
      "DECLARE @Estado NVARCHAR(15);",
      "DECLARE @UltimoIntento DATETIME2(0);",
      "DECLARE @Reclamado BIT=0;",
      "SELECT @Estado=estado, @UltimoIntento=ultimo_intento_en",
      "FROM oltp_resiliencia.email_notificacion_log WITH (UPDLOCK,HOLDLOCK)",
      "WHERE clave_evento=@eventKey;",
      "IF @Estado IS NULL",
      "BEGIN",
      "  INSERT INTO oltp_resiliencia.email_notificacion_log",
      "    (clave_evento,id_estudiante,tipo,estado,intentos,ultimo_intento_en)",
      "  VALUES (@eventKey,@studentId,@kind,N'EnProceso',1,SYSUTCDATETIME());",
      "  SET @Reclamado=1;",
      "END",
      "ELSE IF @Estado=N'Error'",
      "   OR (@Estado=N'EnProceso' AND @UltimoIntento<DATEADD(MINUTE,-30,SYSUTCDATETIME()))",
      "BEGIN",
      "  UPDATE oltp_resiliencia.email_notificacion_log",
      "  SET estado=N'EnProceso', intentos=intentos+1,",
      "      ultimo_intento_en=SYSUTCDATETIME()",
      "  WHERE clave_evento=@eventKey;",
      "  SET @Reclamado=1;",
      "END;",
      "COMMIT TRANSACTION;",
      "SELECT CONVERT(INT,@Reclamado) AS claimed;",
    ].join(" "));
  return result.recordset[0]?.claimed === 1;
}

async function finishNotification(
  pool: ConnectionPool,
  eventKey: string,
  sent: boolean,
): Promise<void> {
  await pool.request()
    .input("eventKey", sql.NVarChar(190), eventKey)
    .input("state", sql.NVarChar(15), sent ? "Enviado" : "Error")
    .query([
      "UPDATE oltp_resiliencia.email_notificacion_log",
      "SET estado=@state,",
      "    enviado_en=CASE WHEN @state=N'Enviado' THEN SYSUTCDATETIME() ELSE NULL END,",
      "    ultimo_intento_en=SYSUTCDATETIME()",
      "WHERE clave_evento=@eventKey AND estado=N'EnProceso';",
    ].join(" "));
}

async function dispatchNotification(
  pool: ConnectionPool,
  item: NotificationMessage,
  counts: NotificationCounts,
): Promise<void> {
  let claimed = false;
  try {
    claimed = await claimNotification(pool, item);
    if (!claimed) {
      incrementCounts(counts, "skipped");
      return;
    }

    const status = await sendEmailJsTestNotification({
      subject: item.subject,
      title: item.title,
      message: item.message,
      notification_type: item.kind,
    });
    const sent = status === "sent";
    await finishNotification(pool, item.eventKey, sent);
    incrementCounts(counts, sent ? "sent" : "failed");
    if (!sent) {
      console.warn("[scheduled-email] envío no completado", {
        tipo: item.kind,
        estado: status,
      });
    }
  } catch (error) {
    if (claimed) {
      await finishNotification(pool, item.eventKey, false).catch(() => undefined);
    }
    console.error("[scheduled-email] no se pudo procesar un evento", {
      tipo: item.kind,
      error: error instanceof Error ? error.name : "unknown_error",
    });
    incrementCounts(counts, "failed");
  }
}

async function getTestStudent(pool: ConnectionPool): Promise<TestStudent | null> {
  const studentCode = process.env.EMAILJS_TEST_STUDENT_CODE?.trim() || "SYN-2026-001";
  const result = await pool.request()
    .input("studentCode", sql.VarChar(20), studentCode)
    .query<TestStudent>([
      "SELECT TOP (1) e.id_estudiante, e.codigo_universitario, e.nombre",
      "FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario=@studentCode",
      "AND e.codigo_universitario LIKE 'SYN-2026-%' AND e.activo=1",
      "AND EXISTS (",
      "  SELECT 1 FROM oltp_resiliencia.terapeuta_estudiante AS a",
      "  WHERE a.id_estudiante=e.id_estudiante AND a.activo=1",
      "    AND a.fecha_inicio<=CONVERT(DATE,DATEADD(HOUR,-5,SYSUTCDATETIME()))",
      "    AND (a.fecha_fin IS NULL OR a.fecha_fin>=CONVERT(DATE,DATEADD(HOUR,-5,SYSUTCDATETIME())))",
      ");",
    ].join(" "));
  return result.recordset[0] ?? null;
}

async function sendSessionReminder(
  pool: ConnectionPool,
  student: TestStudent,
  counts: NotificationCounts,
): Promise<void> {
  const result = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .query<SessionReminder>([
      "SELECT TOP (1)",
      "  s.id_sesion,",
      "  CONVERT(NVARCHAR(19),s.fecha_hora_inicio,120) AS fecha_inicio_key,",
      "  e.nombre AS estudiante, t.nombre AS terapeuta,",
      "  sala.nombre_sala AS sala, sala.modalidad,",
      "  CONVERT(NVARCHAR(10),DATEADD(HOUR,-5,s.fecha_hora_inicio),23) AS fecha_peru,",
      "  CONVERT(NVARCHAR(5),DATEADD(HOUR,-5,s.fecha_hora_inicio),108) AS hora_peru",
      "FROM oltp_resiliencia.sesion_terapia AS s",
      "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante=s.id_estudiante",
      "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta=s.id_terapeuta",
      "INNER JOIN oltp_resiliencia.sala_terapia AS sala ON sala.id_sala=s.id_sala",
      "WHERE s.id_estudiante=@studentId AND s.estado=N'Programada'",
      "  AND s.fecha_hora_inicio>=DATEADD(HOUR,23,SYSUTCDATETIME())",
      "  AND s.fecha_hora_inicio<DATEADD(HOUR,25,SYSUTCDATETIME())",
      "  AND e.activo=1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
      "ORDER BY s.fecha_hora_inicio ASC;",
    ].join(" "));
  const session = result.recordset[0];
  if (!session) return;

  const eventKey = [
    "sesion24",
    session.id_sesion,
    session.fecha_inicio_key.replace(/[^0-9]/g, ""),
  ].join(":");
  await dispatchNotification(pool, {
    eventKey,
    studentId: student.id_estudiante,
    kind: "recordatorio_sesion",
    subject: "Recordatorio de sesión · ResiliaUNT",
    title: "Tienes una sesión programada",
    message: `Te recordamos, ${session.estudiante}, que tienes una sesión programada para el ${session.fecha_peru} a las ${session.hora_peru} (hora de Perú), con ${session.terapeuta}. Modalidad: ${session.modalidad}. Sala: ${session.sala}. Puedes consultar los detalles desde tu portal ResiliaUNT. Si necesitas coordinar un cambio, utiliza los canales de atención de la Sala de Terapia de la UNT.`,
  }, counts);
}

async function sendDailyRegistrationReminder(
  pool: ConnectionPool,
  student: TestStudent,
  localDate: string,
  counts: NotificationCounts,
): Promise<void> {
  const result = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .input("localDate", sql.Date, dateParam(localDate))
    .query<{ pendiente: number }>([
      "SELECT CASE WHEN EXISTS (",
      "  SELECT 1 FROM oltp_resiliencia.registro_diario",
      "  WHERE id_estudiante=@studentId AND fecha=@localDate",
      ") THEN 0 ELSE 1 END AS pendiente;",
    ].join(" "));
  if (result.recordset[0]?.pendiente !== 1) return;

  await dispatchNotification(pool, {
    eventKey: `registro-diario:${student.id_estudiante}:${localDate}`,
    studentId: student.id_estudiante,
    kind: "recordatorio_registro_diario",
    subject: "Recordatorio de seguimiento diario · ResiliaUNT",
    title: "Tu registro diario está disponible",
    message: `Te recordamos, ${student.nombre}, que puedes completar tu registro diario de ResiliaUNT correspondiente al ${localDate}. En tu portal puedes actualizar tus hábitos y tu seguimiento personal. Si ya registraste tu actividad hoy, puedes ignorar este aviso.`,
  }, counts);
}

async function sendWeeklySummary(
  pool: ConnectionPool,
  student: TestStudent,
  weekStart: string,
  weekEnd: string,
  counts: NotificationCounts,
): Promise<void> {
  const habitTableCheck = await pool.request().query<{ existe: number }>([
    "SELECT CASE WHEN OBJECT_ID(N'oltp_resiliencia.registro_habito',N'U') IS NULL",
    "THEN 0 ELSE 1 END AS existe;",
  ].join(" "));
  const habitCountExpression = habitTableCheck.recordset[0]?.existe === 1
    ? [
        "(SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_habito AS rh",
        " WHERE rh.id_estudiante=e.id_estudiante AND rh.fecha>=@weekStart AND rh.fecha<@weekEnd)",
      ].join(" ")
    : [
        "(SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_diario AS rd_h",
        " WHERE rd_h.id_estudiante=e.id_estudiante AND rd_h.fecha>=@weekStart",
        "   AND rd_h.fecha<@weekEnd AND rd_h.id_habito IS NOT NULL)",
      ].join(" ");

  const result = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .input("weekStart", sql.Date, dateParam(weekStart))
    .input("weekEnd", sql.Date, dateParam(weekEnd))
    .input("today", sql.Date, dateParam(weekEnd))
    .query<WeeklySummary>([
      "SELECT",
      "  (SELECT COUNT_BIG(DISTINCT rd.fecha)",
      "   FROM oltp_resiliencia.registro_diario AS rd",
      "   WHERE rd.id_estudiante=e.id_estudiante",
      "     AND rd.fecha>=@weekStart AND rd.fecha<@weekEnd) AS dias_registrados,",
      `  ${habitCountExpression} AS habitos_registrados,`,
      "  (SELECT COUNT_BIG(DISTINCT rm.id_meta)",
      "   FROM oltp_resiliencia.registro_meta AS rm",
      "   INNER JOIN oltp_resiliencia.meta_personal AS mp ON mp.id_meta=rm.id_meta",
      "   WHERE mp.id_estudiante=e.id_estudiante",
      "     AND rm.fecha>=@weekStart AND rm.fecha<@weekEnd",
      "     AND rm.estado=N'Cumplida') AS metas_cumplidas,",
      "  (SELECT COUNT_BIG(*)",
      "   FROM oltp_resiliencia.meta_personal AS m",
      "   OUTER APPLY (",
      "     SELECT TOP (1) rm.estado",
      "     FROM oltp_resiliencia.registro_meta AS rm",
      "     WHERE rm.id_meta=m.id_meta",
      "     ORDER BY rm.fecha DESC, rm.id_registro_meta DESC",
      "   ) AS estado_actual",
      "   WHERE m.id_estudiante=e.id_estudiante AND m.activa=1",
      "     AND m.fecha_objetivo>=@today",
      "     AND m.fecha_objetivo<=DATEADD(DAY,7,@today)",
      "     AND ISNULL(estado_actual.estado,N'Pendiente')<>N'Cumplida') AS metas_proximas,",
      "  (SELECT TOP (1) CONVERT(NVARCHAR(10),DATEADD(HOUR,-5,s.fecha_hora_inicio),23)",
      "   FROM oltp_resiliencia.sesion_terapia AS s",
      "   WHERE s.id_estudiante=e.id_estudiante AND s.estado=N'Programada'",
      "     AND s.fecha_hora_inicio>SYSUTCDATETIME()",
      "   ORDER BY s.fecha_hora_inicio) AS proxima_sesion_fecha,",
      "  (SELECT TOP (1) CONVERT(NVARCHAR(5),DATEADD(HOUR,-5,s.fecha_hora_inicio),108)",
      "   FROM oltp_resiliencia.sesion_terapia AS s",
      "   WHERE s.id_estudiante=e.id_estudiante AND s.estado=N'Programada'",
      "     AND s.fecha_hora_inicio>SYSUTCDATETIME()",
      "   ORDER BY s.fecha_hora_inicio) AS proxima_sesion_hora,",
      "  (SELECT TOP (1) t.nombre",
      "   FROM oltp_resiliencia.sesion_terapia AS s",
      "   INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta=s.id_terapeuta",
      "   WHERE s.id_estudiante=e.id_estudiante AND s.estado=N'Programada'",
      "     AND s.fecha_hora_inicio>SYSUTCDATETIME()",
      "   ORDER BY s.fecha_hora_inicio) AS proxima_sesion_terapeuta,",
      "  (SELECT TOP (1) sala.nombre_sala",
      "   FROM oltp_resiliencia.sesion_terapia AS s",
      "   INNER JOIN oltp_resiliencia.sala_terapia AS sala ON sala.id_sala=s.id_sala",
      "   WHERE s.id_estudiante=e.id_estudiante AND s.estado=N'Programada'",
      "     AND s.fecha_hora_inicio>SYSUTCDATETIME()",
      "   ORDER BY s.fecha_hora_inicio) AS proxima_sesion_sala,",
      "  (SELECT TOP (1) sala.modalidad",
      "   FROM oltp_resiliencia.sesion_terapia AS s",
      "   INNER JOIN oltp_resiliencia.sala_terapia AS sala ON sala.id_sala=s.id_sala",
      "   WHERE s.id_estudiante=e.id_estudiante AND s.estado=N'Programada'",
      "     AND s.fecha_hora_inicio>SYSUTCDATETIME()",
      "   ORDER BY s.fecha_hora_inicio) AS proxima_sesion_modalidad",
      "FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.id_estudiante=@studentId AND e.activo=1",
      "  AND e.codigo_universitario LIKE 'SYN-2026-%';",
    ].join(" "));
  const summary = result.recordset[0];
  if (!summary) return;

  const sessionText = summary.proxima_sesion_fecha
    ? `Tu próxima sesión está programada para el ${summary.proxima_sesion_fecha} a las ${summary.proxima_sesion_hora} (hora de Perú), con ${summary.proxima_sesion_terapeuta}, en ${summary.proxima_sesion_sala} (${summary.proxima_sesion_modalidad}).`
    : "Por ahora no tienes una próxima sesión programada.";

  const goalText = Number(summary.metas_proximas) > 0
    ? ` Tienes ${summary.metas_proximas} meta(s) con fecha objetivo próxima; puedes revisar su avance en tu portal.`
    : "";

  await dispatchNotification(pool, {
    eventKey: `resumen-semanal:${student.id_estudiante}:${weekStart}`,
    studentId: student.id_estudiante,
    kind: "resumen_semanal",
    subject: "Tu resumen semanal de seguimiento · ResiliaUNT",
    title: "Tu resumen semanal",
    message: `Hola, ${student.nombre}. Este es tu resumen de seguimiento del ${weekStart} al ${addDays(weekEnd,-1)}: ${summary.dias_registrados} día(s) con registro, ${summary.habitos_registrados} hábito(s) registrado(s) y ${summary.metas_cumplidas} meta(s) marcada(s) como cumplida(s). ${sessionText}${goalText} Puedes consultar el detalle de tu seguimiento desde tu portal ResiliaUNT. Este resumen es descriptivo y no constituye una evaluación ni un diagnóstico.`,
  }, counts);
}

async function sendGoalReminder(
  pool: ConnectionPool,
  student: TestStudent,
  localDate: string,
  counts: NotificationCounts,
): Promise<void> {
  const result = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .input("today", sql.Date, dateParam(localDate))
    .query<{ id_meta: number; fecha_objetivo: string }>([
      "SELECT TOP (1) m.id_meta, CONVERT(NVARCHAR(10),m.fecha_objetivo,23) AS fecha_objetivo",
      "FROM oltp_resiliencia.meta_personal AS m",
      "OUTER APPLY (",
      "  SELECT TOP (1) rm.estado",
      "  FROM oltp_resiliencia.registro_meta AS rm",
      "  WHERE rm.id_meta=m.id_meta",
      "  ORDER BY rm.fecha DESC, rm.id_registro_meta DESC",
      ") AS estado_actual",
      "WHERE m.id_estudiante=@studentId AND m.activa=1",
      "  AND m.fecha_objetivo>=@today",
      "  AND m.fecha_objetivo<=DATEADD(DAY,3,@today)",
      "  AND ISNULL(estado_actual.estado,N'Pendiente')<>N'Cumplida'",
      "ORDER BY m.fecha_objetivo ASC, m.id_meta ASC;",
    ].join(" "));
  const goal = result.recordset[0];
  if (!goal) return;

  await dispatchNotification(pool, {
    eventKey: `recordatorio-meta:${goal.id_meta}:${goal.fecha_objetivo}`,
    studentId: student.id_estudiante,
    kind: "recordatorio_meta",
    subject: "Recordatorio de meta personal · ResiliaUNT",
    title: "Recuerda revisar tu meta personal",
    message: `Te recordamos, ${student.nombre}, que tienes una meta personal cuya fecha objetivo es el ${goal.fecha_objetivo}. Puedes revisar tu avance y actualizar su estado desde tu portal ResiliaUNT. Este es un recordatorio automático y descriptivo.`,
  }, counts);
}

/**
 * Runs the time-based notifications for one synthetic test profile only.
 * Every message is routed by EmailJS to EMAILJS_TEST_RECIPIENT. It never
 * addresses synthetic .invalid accounts or sends clinical scores/content.
 */
export async function runScheduledStudentEmailNotifications(
  pool: ConnectionPool,
): Promise<ScheduledEmailRunResult> {
  const clockResult = await pool.request().query<LocalClock>([
    "DECLARE @AhoraPeru DATETIME2(0)=DATEADD(HOUR,-5,SYSUTCDATETIME());",
    "SELECT CONVERT(NVARCHAR(10),CONVERT(DATE,@AhoraPeru),23) AS fecha_peru,",
    "       DATEPART(HOUR,@AhoraPeru) AS hora_peru,",
    "       DATEDIFF(DAY,CONVERT(DATE,'19000101'),CONVERT(DATE,@AhoraPeru)) % 7 AS dia_semana_peru;",
  ].join(" "));
  const clock = clockResult.recordset[0];
  if (!clock) throw new Error("No se pudo determinar la hora de referencia de Perú.");

  const result: ScheduledEmailRunResult = {
    perfil_prueba: process.env.EMAILJS_TEST_STUDENT_CODE?.trim() || "SYN-2026-001",
    fecha_peru: clock.fecha_peru,
    recordatorio_sesion: emptyCounts(),
    recordatorio_registro_diario: emptyCounts(),
    resumen_semanal: emptyCounts(),
    recordatorio_meta: emptyCounts(),
  };

  const student = await getTestStudent(pool);
  if (!student) return result;

  await sendSessionReminder(pool, student, result.recordatorio_sesion);

  // The hourly workflow checks these local-time windows. The event log ensures
  // each eligible notification is sent once even when the workflow is retried.
  if (clock.hora_peru >= 20 && clock.hora_peru <= 21) {
    await sendDailyRegistrationReminder(
      pool,
      student,
      clock.fecha_peru,
      result.recordatorio_registro_diario,
    );
  }

  if (clock.dia_semana_peru === 0 && clock.hora_peru >= 9 && clock.hora_peru <= 10) {
    const previousWeekStart = addDays(clock.fecha_peru, -7);
    await sendWeeklySummary(
      pool,
      student,
      previousWeekStart,
      clock.fecha_peru,
      result.resumen_semanal,
    );
  }

  if (clock.hora_peru >= 9 && clock.hora_peru <= 10) {
    await sendGoalReminder(
      pool,
      student,
      clock.fecha_peru,
      result.recordatorio_meta,
    );
  }

  return result;
}
