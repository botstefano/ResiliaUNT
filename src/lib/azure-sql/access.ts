import "server-only";

import sql, { type ConnectionPool } from "mssql";
import type { AppProfile } from "@/lib/auth/context";

/** Returns only active students the current profile is allowed to access. */
export async function getAzureVisibleStudentIds(
  pool: ConnectionPool,
  profile: AppProfile,
): Promise<number[]> {
  if (profile.rol === "estudiante") {
    return profile.id_estudiante ? [profile.id_estudiante] : [];
  }

  if (profile.rol === "terapeuta") {
    if (!profile.id_terapeuta) return [];
    const result = await pool.request()
      .input("therapistId", sql.Int, profile.id_terapeuta)
      .query<{ id_estudiante: number }>(\`
        SELECT a.id_estudiante
        FROM oltp_resiliencia.terapeuta_estudiante AS a
        INNER JOIN oltp_resiliencia.estudiante AS e
          ON e.id_estudiante = a.id_estudiante
        WHERE a.id_terapeuta = @therapistId
          AND a.activo = 1
          AND a.fecha_inicio <= CONVERT(DATE, SYSUTCDATETIME())
          AND (a.fecha_fin IS NULL OR a.fecha_fin >= CONVERT(DATE, SYSUTCDATETIME()))
          AND e.activo = 1
        ORDER BY a.id_estudiante;
      \`);
    return [...new Set(result.recordset.map((row) => Number(row.id_estudiante)))];
  }

  if (profile.rol === "administrador") {
    const result = await pool.request().query<{ id_estudiante: number }>(\`
      SELECT id_estudiante
      FROM oltp_resiliencia.estudiante
      WHERE activo = 1
      ORDER BY id_estudiante;
    \`);
    return result.recordset.map((row) => Number(row.id_estudiante));
  }

  return [];
}

export async function isAzureStudentAssigned(
  pool: ConnectionPool,
  therapistId: number,
  studentId: number,
): Promise<boolean> {
  const result = await pool.request()
    .input("therapistId", sql.Int, therapistId)
    .input("studentId", sql.Int, studentId)
    .query<{ allowed: number }>(\`
      SELECT TOP (1) 1 AS allowed
      FROM oltp_resiliencia.terapeuta_estudiante AS a
      INNER JOIN oltp_resiliencia.estudiante AS e
        ON e.id_estudiante = a.id_estudiante
      WHERE a.id_terapeuta = @therapistId
        AND a.id_estudiante = @studentId
        AND a.activo = 1
        AND a.fecha_inicio <= CONVERT(DATE, SYSUTCDATETIME())
        AND (a.fecha_fin IS NULL OR a.fecha_fin >= CONVERT(DATE, SYSUTCDATETIME()))
        AND e.activo = 1;
    \`);
  return result.recordset.length > 0;
}

/** Bind a short list of integer identifiers without interpolating values into SQL. */
export function bindIntegerList(
  request: sql.Request,
  prefix: string,
  values: number[],
): string {
  if (!values.length) return "(NULL)";
  const names = values.map((value, index) => {
    const name = prefix + index;
    request.input(name, sql.Int, value);
    return "@" + name;
  });
  return "(" + names.join(",") + ")";
}
