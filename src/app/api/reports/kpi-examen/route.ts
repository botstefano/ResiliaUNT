import { NextResponse } from "next/server";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { bindIntegerList, getAzureVisibleStudentIds } from "@/lib/azure-sql/access";

export const dynamic = "force-dynamic";

type YearRow = { anio: number };
type MonthlyRow = {
  mes: number;
  evaluaciones: number | string;
  medida: number | string | null;
  kpi_examen: number | string | null;
};

export async function GET(request: Request) {
  const app = await getApplicationContext();

  if (!app.user) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  if (app.backend !== "azure" || !app.profile) {
    return NextResponse.json(
      { error: "El KPI del examen requiere una sesión conectada a Azure SQL." },
      { status: 403 },
    );
  }

  if (!["terapeuta", "administrador"].includes(app.profile.rol)) {
    return NextResponse.json({ error: "No tienes permiso para consultar este indicador." }, { status: 403 });
  }

  const rawYear = new URL(request.url).searchParams.get("anio");
  const requestedYear = rawYear === null ? null : Number(rawYear);

  if (rawYear !== null && (!/^\d{4}$/.test(rawYear) || !Number.isInteger(requestedYear) || requestedYear! < 1900 || requestedYear! > 2100)) {
    return NextResponse.json({ error: "El año seleccionado no es válido." }, { status: 400 });
  }

  try {
    const studentIds = await getAzureVisibleStudentIds(app.pool, app.profile);
    if (!studentIds.length) {
      return NextResponse.json({
        years: [],
        selectedYear: null,
        summary: { evaluaciones: 0, medidaBRS: null, kpiExamen: null },
        monthly: [],
        notice: "No hay estudiantes activos dentro de la cartera autorizada.",
      }, { headers: { "Cache-Control": "no-store, private" } });
    }

    const yearsRequest = app.pool.request();
    const yearsIds = bindIntegerList(yearsRequest, "student", studentIds);
    const yearsResult = await yearsRequest.query<YearRow>([
      "SELECT DISTINCT t.anio",
      "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "INNER JOIN datamart_resiliencia.dim_instrumento AS i ON i.instrumento_key = f.instrumento_key",
      "WHERE i.codigo_instrumento = 'BRS-6'",
      "AND i.version_instrumento = 'SYNTHETIC-TEST-ONLY'",
      "AND EXISTS (",
      "  SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "  WHERE e.codigo_universitario = d.codigo_universitario",
      "  AND e.id_estudiante IN " + yearsIds,
      "  AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
      ")",
      "ORDER BY t.anio DESC;",
    ].join(" "));

    const years = yearsResult.recordset.map((row) => Number(row.anio));
    const selectedYear = requestedYear ?? years[0] ?? null;

    if (selectedYear === null) {
      return NextResponse.json({
        years,
        selectedYear: null,
        summary: { evaluaciones: 0, medidaBRS: null, kpiExamen: null },
        monthly: [],
        notice: "Todavía no hay evaluaciones BRS-6 para la cartera autorizada.",
      }, { headers: { "Cache-Control": "no-store, private" } });
    }

    if (!years.includes(selectedYear)) {
      return NextResponse.json({ error: "No existen evaluaciones BRS-6 para el año seleccionado." }, { status: 404 });
    }

    const monthlyRequest = app.pool.request()
      .input("anio", sql.SmallInt, selectedYear);
    const monthlyIds = bindIntegerList(monthlyRequest, "student", studentIds);

    const monthlyResult = await monthlyRequest.query<MonthlyRow>([
      "SELECT",
      "t.mes,",
      "COUNT_BIG(*) AS evaluaciones,",
      "AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(12,4))) AS medida,",
      "CAST(",
      "  AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(12,4)))",
      "  / NULLIF(AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(12,4))), 0) * 1.1",
      "  AS DECIMAL(10,4)",
      ") AS kpi_examen",
      "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "INNER JOIN datamart_resiliencia.dim_instrumento AS i ON i.instrumento_key = f.instrumento_key",
      "WHERE t.anio = @anio",
      "AND i.codigo_instrumento = 'BRS-6'",
      "AND i.version_instrumento = 'SYNTHETIC-TEST-ONLY'",
      "AND EXISTS (",
      "  SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "  WHERE e.codigo_universitario = d.codigo_universitario",
      "  AND e.id_estudiante IN " + monthlyIds,
      "  AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
      ")",
      "GROUP BY t.mes",
      "ORDER BY t.mes;",
    ].join(" "));

    const monthly = monthlyResult.recordset.map((row) => ({
      mes: Number(row.mes),
      evaluaciones: Number(row.evaluaciones),
      medidaBRS: row.medida === null ? null : Number(row.medida),
      kpiExamen: row.kpi_examen === null ? null : Number(row.kpi_examen),
    }));

    const totalEvaluaciones = monthly.reduce((sum, row) => sum + row.evaluaciones, 0);
    const weightedMeasure = totalEvaluaciones
      ? monthly.reduce((sum, row) => sum + (row.medidaBRS ?? 0) * row.evaluaciones, 0) / totalEvaluaciones
      : null;
    const overallKpi = weightedMeasure !== null && weightedMeasure !== 0
      ? (weightedMeasure / weightedMeasure) * 1.1
      : null;

    return NextResponse.json({
      years,
      selectedYear,
      summary: {
        evaluaciones: totalEvaluaciones,
        medidaBRS: weightedMeasure === null ? null : Number(weightedMeasure.toFixed(2)),
        kpiExamen: overallKpi,
      },
      monthly,
      formula: "Medida / Medida × 1.1",
      measure: "Promedio mensual BRS-6 (puntaje_brs_promedio, escala 1–5)",
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("[kpi-examen] Error consultando Azure SQL:", error);
    return NextResponse.json({ error: "No se pudo cargar el KPI del examen desde Azure SQL." }, { status: 503 });
  }
}
