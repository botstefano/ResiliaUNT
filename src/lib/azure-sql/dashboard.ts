import "server-only";

import sql, { type ConnectionPool } from "mssql";
import type { AppProfile } from "@/lib/auth/context";
import { emptyDashboard, type DashboardSummary } from "@/lib/analytics/dashboard";
import { getAzureVisibleStudentIds, bindIntegerList } from "@/lib/azure-sql/access";
import { todayInPeru } from "@/lib/dates";

export type AzureDashboardSummary = DashboardSummary & {
  intrusiveReferenceDays: number | null;
  ptgiAverage: number | null;
  ptgiCount: number;
};

const emptyAzureDashboard: AzureDashboardSummary = {
  ...emptyDashboard,
  intrusiveReferenceDays: null,
  ptgiAverage: null,
  ptgiCount: 0,
};

function dateRange() {
  const today = todayInPeru();
  const [year, month] = today.split("-").map(Number);
  const from = new Date(Date.UTC(year, month - 12, 1));
  return {
    today,
    from: from.toISOString().slice(0, 10),
  };
}

/**
 * Aggregates each fact independently and applies an OLTP identity scope.
 * No fact tables are joined to each other, avoiding grain multiplication.
 */
export async function getAzureDashboardSummary(
  pool: ConnectionPool,
  profile: AppProfile,
): Promise<AzureDashboardSummary> {
  const studentIds = await getAzureVisibleStudentIds(pool, profile);
  if (!studentIds.length) return emptyAzureDashboard;

  const { today, from } = dateRange();
  const run = async <T>(sqlText: string) => {
    const request = pool.request()
      .input("periodStart", sql.Date, new Date(from + "T12:00:00Z"))
      .input("periodEnd", sql.Date, new Date(today + "T12:00:00Z"));
    const ids = bindIntegerList(request, "student", studentIds);
    const result = await request.query<T>(sqlText.replaceAll("__STUDENT_IDS__", ids));
    return result.recordset;
  };

  const [brs, clinical, goals, network, habits, brsTrend, clinicalTrend, ptgi] = await Promise.all([
    run<{
      avg_brs: number | string | null; evaluations: number; students: number;
    }>(`
      SELECT
        AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(10,2))) AS avg_brs,
        COUNT_BIG(*) AS evaluations,
        COUNT(DISTINCT d.codigo_universitario) AS students
      FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1
          FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        );
    `),
    run<{
      reference_days: number; avg_intrusive: number | string | null; evaluations: number;
    }>(`
      SELECT f.periodo_referencia_dias AS reference_days,
             AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS avg_intrusive,
             COUNT_BIG(*) AS evaluations
      FROM datamart_resiliencia.fact_evaluacion_clinica AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        )
      GROUP BY f.periodo_referencia_dias
      ORDER BY COUNT_BIG(*) DESC, f.periodo_referencia_dias;
    `),
    run<{
      completed: number | string | null; pending: number | string | null; records: number;
    }>(`
      SELECT SUM(CAST(f.metas_cumplidas AS DECIMAL(18,2))) AS completed,
             SUM(CAST(f.metas_pendientes AS DECIMAL(18,2))) AS pending,
             COUNT_BIG(*) AS records
      FROM datamart_resiliencia.fact_metas AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        );
    `),
    run<{
      avg_interactions: number | string | null; records: number; students: number;
    }>(`
      SELECT AVG(CAST(f.interacciones_sociales AS DECIMAL(10,2))) AS avg_interactions,
             COUNT_BIG(*) AS records,
             COUNT(DISTINCT f.estudiante_key) AS students
      FROM datamart_resiliencia.fact_red_apoyo AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        );
    `),
    run<{ records: number }>(`
      SELECT COUNT_BIG(*) AS records
      FROM datamart_resiliencia.fact_registro_habitos AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        );
    `),
    run<{ month: string; value: number | string | null }>(`
      SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS month,
             AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(10,2))) AS value
      FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        )
      GROUP BY t.anio, t.mes;
    `),
    run<{ month: string; value: number | string | null }>(`
      SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS month,
             AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS value
      FROM datamart_resiliencia.fact_evaluacion_clinica AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND f.periodo_referencia_dias = 7
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        )
      GROUP BY t.anio, t.mes;
    `),
    run<{ avg_ptgi: number | string | null; evaluations: number }>(`
      SELECT AVG(CAST(f.puntaje_total_cpt AS DECIMAL(10,2))) AS avg_ptgi,
             COUNT_BIG(*) AS evaluations
      FROM datamart_resiliencia.fact_crecimiento_postraumatico AS f
      INNER JOIN datamart_resiliencia.dim_tiempo AS t
        ON t.tiempo_key = f.tiempo_key
      INNER JOIN datamart_resiliencia.dim_estudiante AS d
        ON d.estudiante_key = f.estudiante_key
      WHERE t.fecha BETWEEN @periodStart AND @periodEnd
        AND EXISTS (
          SELECT 1 FROM oltp_resiliencia.estudiante AS e
          WHERE e.codigo_universitario = d.codigo_universitario
            AND e.id_estudiante IN __STUDENT_IDS__
        );
    `),
  ]);

  const brsRow = brs[0];
  const clinicalRow = clinical.find((row) => Number(row.reference_days) === 7);
  const goalRow = goals[0];
  const networkRow = network[0];

  const resilience = brsRow?.avg_brs == null ? null : Number(brsRow.avg_brs);
  const intrusive = clinicalRow?.avg_intrusive == null ? null : Number(clinicalRow.avg_intrusive);
  const completed = Number(goalRow?.completed ?? 0);
  const pending = Number(goalRow?.pending ?? 0);
  const goalCompletionPct = completed + pending > 0
    ? (completed / (completed + pending)) * 100
    : null;
  const interactionsAvg = networkRow?.avg_interactions == null
    ? null
    : Number(networkRow.avg_interactions);

  const trendByMonth = new Map<string, { month: string; resilience: number | null; intrusive: number | null }>();
  for (const row of brsTrend) {
    trendByMonth.set(row.month, {
      month: row.month.slice(5, 7) + "/" + row.month.slice(2, 4),
      resilience: row.value == null ? null : Number(row.value),
      intrusive: null,
    });
  }
  for (const row of clinicalTrend) {
    const previous = trendByMonth.get(row.month) ?? {
      month: row.month.slice(5, 7) + "/" + row.month.slice(2, 4),
      resilience: null,
      intrusive: null,
    };
    previous.intrusive = row.value == null ? null : Number(row.value);
    trendByMonth.set(row.month, previous);
  }

  return {
    resilience,
    intrusivePer30Days: intrusive,
    goalCompletionPct,
    activeSupportPct: null,
    activeContactsAvg: null,
    interactionsAvg,
    evaluationsCount: Number(brsRow?.evaluations ?? 0),
    evaluatedStudentsCount: Number(brsRow?.students ?? 0),
    goalsCount: Number(goalRow?.records ?? 0),
    supportEvaluationsCount: Number(networkRow?.records ?? 0),
    supportStudentsCount: Number(networkRow?.students ?? 0),
    habitsCompletionPct: null,
    habitRecordsCount: Number(habits[0]?.records ?? 0),
    habitResilienceCorrelation: null,
    habitIntrusiveCorrelation: null,
    habitAssociationStudents: 0,
    trend: [...trendByMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value),
    intrusiveReferenceDays: clinicalRow ? Number(clinicalRow.reference_days) : null,
    ptgiAverage: ptgi[0]?.avg_ptgi == null ? null : Number(ptgi[0].avg_ptgi),
    ptgiCount: Number(ptgi[0]?.evaluations ?? 0),
  };
}
