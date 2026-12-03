import "server-only";

import sql, { type ConnectionPool } from "mssql";
import { todayInPeru } from "@/lib/dates";

export type AzureChatAlertType = "solicitud_contacto" | "prioridad_seguridad";

export type AzureChatAlert = {
  id: number;
  tipo: AzureChatAlertType;
  creadaEn: Date | string;
  estudiante: string;
  codigo: string;
  ciclo: number | null;
  turno: string | null;
};

export async function createAzureStudentAlert(
  pool: ConnectionPool,
  studentId: number,
  type: AzureChatAlertType,
): Promise<{ saved: boolean; created: boolean }> {
  const assigned = await pool.request()
    .input("studentId", sql.Int, studentId)
    .input("today", sql.Date, new Date(todayInPeru() + "T12:00:00.000Z"))
    .query<{ id_terapeuta: number }>([
      "SELECT DISTINCT a.id_terapeuta",
      "FROM oltp_resiliencia.terapeuta_estudiante AS a",
      "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = a.id_estudiante",
      "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta = a.id_terapeuta",
      "WHERE a.id_estudiante = @studentId AND a.activo = 1",
      "AND a.fecha_inicio <= @today AND (a.fecha_fin IS NULL OR a.fecha_fin >= @today)",
      "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
      "AND t.activo = 1 AND t.codigo_terapeuta LIKE 'SYN-TER-%';",
    ].join(" "));
  if (!assigned.recordset.length) return { saved: false, created: false };

  let anySaved = false;
  let anyCreated = false;
  for (const row of assigned.recordset) {
    const existing = await pool.request()
      .input("studentId", sql.Int, studentId)
      .input("therapistId", sql.Int, row.id_terapeuta)
      .input("type", sql.NVarChar(30), type)
      .query<{ id_alerta: number }>([
        "SELECT TOP (1) id_alerta",
        "FROM oltp_resiliencia.chatbot_alerta",
        "WHERE id_estudiante = @studentId AND id_terapeuta = @therapistId",
        "AND tipo = @type AND estado = N'Pendiente'",
        "AND creada_en >= DATEADD(MINUTE, -15, SYSUTCDATETIME())",
        "ORDER BY creada_en DESC;",
      ].join(" "));
    if (existing.recordset.length) {
      anySaved = true;
      continue;
    }

    await pool.request()
      .input("studentId", sql.Int, studentId)
      .input("therapistId", sql.Int, row.id_terapeuta)
      .input("type", sql.NVarChar(30), type)
      .query([
        "INSERT INTO oltp_resiliencia.chatbot_alerta",
        "(id_estudiante, id_terapeuta, tipo, estado)",
        "VALUES (@studentId, @therapistId, @type, N'Pendiente');",
      ].join(" "));
    anySaved = true;
    anyCreated = true;
  }
  return { saved: anySaved, created: anyCreated };
}

export async function listAzureTherapistAlerts(
  pool: ConnectionPool,
  therapistId: number,
): Promise<AzureChatAlert[]> {
  const result = await pool.request()
    .input("therapistId", sql.Int, therapistId)
    .input("today", sql.Date, new Date(todayInPeru() + "T12:00:00.000Z"))
    .query<{
      id_alerta: number;
      tipo: AzureChatAlertType;
      creada_en: Date | string;
      nombre: string;
      codigo_universitario: string;
      ciclo_academico: number | null;
      turno: string | null;
    }>([
      "SELECT TOP (25) a.id_alerta, a.tipo, a.creada_en,",
      "e.nombre, e.codigo_universitario, e.ciclo_academico, e.turno",
      "FROM oltp_resiliencia.chatbot_alerta AS a",
      "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = a.id_estudiante",
      "WHERE a.id_terapeuta = @therapistId AND a.estado = N'Pendiente'",
      "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
      "AND EXISTS (",
      "  SELECT 1 FROM oltp_resiliencia.terapeuta_estudiante AS rel",
      "  WHERE rel.id_terapeuta = a.id_terapeuta AND rel.id_estudiante = a.id_estudiante",
      "    AND rel.activo = 1 AND rel.fecha_inicio <= @today",
      "    AND (rel.fecha_fin IS NULL OR rel.fecha_fin >= @today)",
      ")",
      "ORDER BY a.creada_en DESC;",
    ].join(" "));
  return result.recordset.map((row) => ({
    id: Number(row.id_alerta),
    tipo: row.tipo,
    creadaEn: row.creada_en,
    estudiante: row.nombre,
    codigo: row.codigo_universitario,
    ciclo: row.ciclo_academico,
    turno: row.turno,
  }));
}


export type AzureAlertNotificationContext = {
  estudiante: string;
  codigo: string;
  terapeuta: string;
};

/**
 * Returns the synthetic student's notification context for a pending alert
 * owned by the authenticated therapist and backed by a current assignment.
 */
export async function getAzureAlertNotificationContext(
  pool: ConnectionPool,
  therapistId: number,
  alertId: number,
): Promise<AzureAlertNotificationContext | null> {
  const result = await pool.request()
    .input("therapistId", sql.Int, therapistId)
    .input("alertId", sql.BigInt, alertId)
    .input("today", sql.Date, new Date(todayInPeru() + "T12:00:00.000Z"))
    .query<AzureAlertNotificationContext>([
      "SELECT TOP (1) e.nombre AS estudiante, e.codigo_universitario AS codigo, t.nombre AS terapeuta",
      "FROM oltp_resiliencia.chatbot_alerta AS a",
      "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = a.id_estudiante",
      "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta = a.id_terapeuta",
      "INNER JOIN oltp_resiliencia.terapeuta_estudiante AS rel",
      "  ON rel.id_estudiante = a.id_estudiante AND rel.id_terapeuta = a.id_terapeuta",
      "WHERE a.id_alerta = @alertId AND a.id_terapeuta = @therapistId",
      "AND a.estado = N'Pendiente'",
      "AND rel.activo = 1 AND rel.fecha_inicio <= @today",
      "AND (rel.fecha_fin IS NULL OR rel.fecha_fin >= @today)",
      "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
      "AND t.activo = 1 AND t.codigo_terapeuta LIKE 'SYN-TER-%';",
    ].join(" "));
  return result.recordset[0] ?? null;
}

export async function markAzureAlertAttended(
  pool: ConnectionPool,
  therapistId: number,
  alertId: number,
): Promise<boolean> {
  const result = await pool.request()
    .input("therapistId", sql.Int, therapistId)
    .input("alertId", sql.BigInt, alertId)
    .input("today", sql.Date, new Date(todayInPeru() + "T12:00:00.000Z"))
    .query<{ id_alerta: number }>([
      "UPDATE a",
      "SET estado = N'Atendida', atendida_en = SYSUTCDATETIME()",
      "OUTPUT INSERTED.id_alerta",
      "FROM oltp_resiliencia.chatbot_alerta AS a",
      "WHERE a.id_alerta = @alertId AND a.id_terapeuta = @therapistId",
      "AND a.estado = N'Pendiente'",
      "AND EXISTS (",
      "  SELECT 1 FROM oltp_resiliencia.terapeuta_estudiante AS rel",
      "  WHERE rel.id_terapeuta = a.id_terapeuta AND rel.id_estudiante = a.id_estudiante",
      "    AND rel.activo = 1 AND rel.fecha_inicio <= @today",
      "    AND (rel.fecha_fin IS NULL OR rel.fecha_fin >= @today)",
      ");",
    ].join(" "));
  return result.recordset.length > 0;
}
