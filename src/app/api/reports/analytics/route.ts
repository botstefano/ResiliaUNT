import { NextResponse } from "next/server";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureVisibleStudentIds, bindIntegerList } from "@/lib/azure-sql/access";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { todayInPeru } from "@/lib/dates";

export const dynamic = "force-dynamic";

type MonthRow = {
  mes: string;
  valor: number | string | null;
};
type AssociationPair = {
  codigo_universitario: string;
  habito: string;
  intensidad: string;
  dias_registrados: number | string;
};
type IntrusivePair = {
  codigo_universitario: string;
  promedio_intrusivos: number | string;
};

function asSqlDate(value: string): Date {
  return new Date(value + "T12:00:00.000Z");
}

function getDefaultFromDate(today: string): string {
  const date = new Date(today + "T12:00:00.000Z");
  date.setUTCMonth(date.getUTCMonth() - 12);
  date.setUTCDate(1);
  return date.toISOString().slice(0, 10);
}

function isDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00.000Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function num(value: number | string | null | undefined): number {
  return value == null ? 0 : Number(value);
}

function percent(done: number, donePlusPending: number): number | null {
  return donePlusPending > 0
    ? Number((done * 100 / donePlusPending).toFixed(2))
    : null;
}

function pearson(pairs: Array<{ x: number; y: number }>): number | null {
  if (pairs.length < 10) return null;
  const meanX = pairs.reduce((sum, pair) => sum + pair.x, 0) / pairs.length;
  const meanY = pairs.reduce((sum, pair) => sum + pair.y, 0) / pairs.length;
  let numerator = 0;
  let sumX = 0;
  let sumY = 0;
  for (const pair of pairs) {
    const x = pair.x - meanX;
    const y = pair.y - meanY;
    numerator += x * y;
    sumX += x * x;
    sumY += y * y;
  }
  const denominator = Math.sqrt(sumX * sumY);
  if (!denominator) return null;
  return Number((numerator / denominator).toFixed(3));
}

export async function GET(request: Request) {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (
    app.backend !== "azure"
    || !app.profile
    || !["terapeuta", "administrador"].includes(app.profile.rol)
  ) {
    return NextResponse.json({ error: "Los reportes BI están disponibles en el portal profesional con Azure SQL." }, { status: 403 });
  }

  const url = new URL(request.url);
  const today = todayInPeru();
  const from = url.searchParams.get("desde") ?? getDefaultFromDate(today);
  const to = url.searchParams.get("hasta") ?? today;
  const cycleRaw = url.searchParams.get("ciclo");
  const shiftRaw = url.searchParams.get("turno");
  const cycle = cycleRaw ? Number(cycleRaw) : null;
  const shift = shiftRaw?.trim() || null;

  if (!isDate(from) || !isDate(to) || from > to) {
    return NextResponse.json({ error: "Selecciona un período válido: fecha inicial menor o igual a la final." }, { status: 400 });
  }
  if (cycle !== null && (!Number.isInteger(cycle) || cycle < 1 || cycle > 20)) {
    return NextResponse.json({ error: "El ciclo académico seleccionado no es válido." }, { status: 400 });
  }
  if (shift && shift.length > 20) {
    return NextResponse.json({ error: "El turno seleccionado no es válido." }, { status: 400 });
  }

  try {
    const pool = await getAzureSqlPool();
    const studentIds = await getAzureVisibleStudentIds(pool, app.profile);
    if (!studentIds.length) {
      return NextResponse.json({
        filters: { desde: from, hasta: to, ciclo: cycle, turno: shift },
        options: { ciclos: [], turnos: [] },
        r1: { monthly: [], sessions: [] },
        r2: { habits: [], associations: [] },
        r3: { goals: [], support: [] },
        r4: { growth: [] },
        notice: "No hay estudiantes activos dentro de la cartera autorizada.",
      }, { headers: { "Cache-Control": "no-store, private" } });
    }

    const makeRequest = () => {
      const query = pool.request()
        .input("periodStart", sql.Date, asSqlDate(from))
        .input("periodEnd", sql.Date, asSqlDate(to))
        .input("cycle", sql.TinyInt, cycle)
        .input("shift", sql.NVarChar(20), shift);
      const ids = bindIntegerList(query, "student", studentIds);
      return { query, ids };
    };

    const [optionsResult, brsResult, intrusiveResult, sessionsResult, habitResult,
      habitStudentResult, intrusiveStudentResult, goalsResult, supportResult, growthResult] = await Promise.all([
      (() => {
        const { query, ids } = makeRequest();
        return query.query<{ ciclo_academico: number | null; turno: string | null }>([
          "SELECT DISTINCT ciclo_academico, turno",
          "FROM oltp_resiliencia.estudiante",
          "WHERE id_estudiante IN " + ids,
          "AND activo = 1 AND codigo_universitario LIKE 'SYN-2026-%';",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<MonthRow & { evaluaciones: number }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(10,2))) AS valor,",
          "COUNT_BIG(*) AS evaluaciones",
          "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes ORDER BY t.anio, t.mes;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<MonthRow & { evaluaciones: number }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS valor,",
          "COUNT_BIG(*) AS evaluaciones",
          "FROM datamart_resiliencia.fact_evaluacion_clinica AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd AND f.periodo_referencia_dias = 7",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes ORDER BY t.anio, t.mes;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<MonthRow & { sesiones: number }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "SUM(CAST(f.sesiones_realizadas AS BIGINT)) AS sesiones",
          "FROM datamart_resiliencia.fact_sesion_terapia AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes ORDER BY t.anio, t.mes;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<{
          mes: string; habito: string; intensidad: string;
          dias_registrados: number | string; estudiantes: number;
        }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "h.nombre AS habito, i.nivel AS intensidad,",
          "SUM(CAST(f.dias_registrados AS BIGINT)) AS dias_registrados,",
          "COUNT_BIG(*) AS registros, COUNT(DISTINCT d.codigo_universitario) AS estudiantes",
          "FROM datamart_resiliencia.fact_registro_habitos AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "INNER JOIN datamart_resiliencia.dim_habito AS h ON h.habito_key = f.habito_key",
          "INNER JOIN datamart_resiliencia.dim_intensidad AS i ON i.intensidad_key = f.intensidad_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes, h.nombre, i.nivel",
          "ORDER BY t.anio, t.mes, h.nombre, i.nivel;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<AssociationPair>([
          "SELECT d.codigo_universitario, h.nombre AS habito, i.nivel AS intensidad,",
          "SUM(CAST(f.dias_registrados AS BIGINT)) AS dias_registrados",
          "FROM datamart_resiliencia.fact_registro_habitos AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "INNER JOIN datamart_resiliencia.dim_habito AS h ON h.habito_key = f.habito_key",
          "INNER JOIN datamart_resiliencia.dim_intensidad AS i ON i.intensidad_key = f.intensidad_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY d.codigo_universitario, h.nombre, i.nivel;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<IntrusivePair>([
          "SELECT d.codigo_universitario,",
          "AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS promedio_intrusivos",
          "FROM datamart_resiliencia.fact_evaluacion_clinica AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd AND f.periodo_referencia_dias = 7",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY d.codigo_universitario;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<{
          mes: string; categoria: string; cumplidas: number | string;
          pendientes: number | string; porcentaje: number | string | null;
        }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "m.categoria,",
          "SUM(CAST(f.metas_cumplidas AS DECIMAL(18,2))) AS cumplidas,",
          "SUM(CAST(f.metas_pendientes AS DECIMAL(18,2))) AS pendientes,",
          "CAST(100.0 * SUM(CAST(f.metas_cumplidas AS DECIMAL(18,2))) /",
          "NULLIF(SUM(CAST(f.metas_cumplidas + f.metas_pendientes AS DECIMAL(18,2))), 0)",
          "AS DECIMAL(8,2)) AS porcentaje",
          "FROM datamart_resiliencia.fact_metas AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "INNER JOIN datamart_resiliencia.dim_meta_categoria AS m ON m.meta_key = f.meta_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes, m.categoria",
          "ORDER BY t.anio, t.mes, m.categoria;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<{
          mes: string; nivel: string; registros: number;
          interacciones_promedio: number | string | null; estudiantes: number;
        }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "r.nivel, COUNT_BIG(*) AS registros,",
          "AVG(CAST(f.interacciones_sociales AS DECIMAL(10,2))) AS interacciones_promedio,",
          "COUNT(DISTINCT d.codigo_universitario) AS estudiantes",
          "FROM datamart_resiliencia.fact_red_apoyo AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "INNER JOIN datamart_resiliencia.dim_red_apoyo AS r ON r.red_key = f.red_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes, r.nivel",
          "ORDER BY t.anio, t.mes, r.nivel;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = makeRequest();
        return query.query<{
          mes: string; codigo_instrumento: string; version_instrumento: string;
          evaluaciones: number; promedio: number | string | null;
        }>([
          "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
          "i.codigo_instrumento, i.version_instrumento, COUNT_BIG(*) AS evaluaciones,",
          "AVG(CAST(f.puntaje_total_cpt AS DECIMAL(10,2))) AS promedio",
          "FROM datamart_resiliencia.fact_crecimiento_postraumatico AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "INNER JOIN datamart_resiliencia.dim_instrumento AS i ON i.instrumento_key = f.instrumento_key",
          "WHERE t.fecha BETWEEN @periodStart AND @periodEnd AND i.codigo_instrumento = N'PTGI-21'",
          "AND (@cycle IS NULL OR d.ciclo_academico = @cycle)",
          "AND (@shift IS NULL OR d.turno = @shift)",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%')",
          "GROUP BY t.anio, t.mes, i.codigo_instrumento, i.version_instrumento",
          "ORDER BY t.anio, t.mes, i.version_instrumento;",
        ].join(" "));
      })(),
    ]);

    const monthMap = new Map<string, {
      mes: string; brsPromedio: number | null; evaluacionesBRS: number;
      intrusivosPromedio: number | null; evaluacionesIntrusivos: number;
      sesionesRealizadas: number;
    }>();
    const getMonth = (month: string) => {
      const value = monthMap.get(month) ?? {
        mes: month, brsPromedio: null, evaluacionesBRS: 0,
        intrusivosPromedio: null, evaluacionesIntrusivos: 0,
        sesionesRealizadas: 0,
      };
      monthMap.set(month, value);
      return value;
    };
    for (const row of brsResult.recordset) {
      const item = getMonth(row.mes);
      item.brsPromedio = row.valor == null ? null : num(row.valor);
      item.evaluacionesBRS = Number(row.evaluaciones);
    }
    for (const row of intrusiveResult.recordset) {
      const item = getMonth(row.mes);
      item.intrusivosPromedio = row.valor == null ? null : num(row.valor);
      item.evaluacionesIntrusivos = Number(row.evaluaciones);
    }
    for (const row of sessionsResult.recordset) {
      const item = getMonth(row.mes);
      item.sesionesRealizadas = Number(row.sesiones);
    }

    const intrusiveByStudent = new Map<string, number>();
    for (const row of intrusiveStudentResult.recordset) {
      intrusiveByStudent.set(row.codigo_universitario, num(row.promedio_intrusivos));
    }
    const associationGroups = new Map<string, {
      habito: string; intensidad: string;
      pairs: Array<{ x: number; y: number }>;
    }>();
    for (const row of habitStudentResult.recordset) {
      const y = intrusiveByStudent.get(row.codigo_universitario);
      if (y === undefined) continue;
      const key = row.habito + "||" + row.intensidad;
      const group = associationGroups.get(key) ?? {
        habito: row.habito, intensidad: row.intensidad, pairs: [],
      };
      group.pairs.push({ x: num(row.dias_registrados), y });
      associationGroups.set(key, group);
    }

    const associations = [...associationGroups.values()].map((group) => ({
      habito: group.habito,
      intensidad: group.intensidad,
      estudiantesEmparejados: group.pairs.length,
      diasRegistradosPromedio: group.pairs.length
        ? Number((group.pairs.reduce((sum, pair) => sum + pair.x, 0) / group.pairs.length).toFixed(2))
        : null,
      intrusivosPromedio: group.pairs.length
        ? Number((group.pairs.reduce((sum, pair) => sum + pair.y, 0) / group.pairs.length).toFixed(2))
        : null,
      correlacionPearson: pearson(group.pairs),
      interpretacion: group.pairs.length < 10
        ? "Muestra insuficiente: se requieren al menos 10 estudiantes emparejados."
        : "Asociación descriptiva; no demuestra causalidad ni efectividad.",
    })).sort((a, b) => b.estudiantesEmparejados - a.estudiantesEmparejados);

    const completed = goalsResult.recordset.reduce((sum, row) => sum + num(row.cumplidas), 0);
    const pending = goalsResult.recordset.reduce((sum, row) => sum + num(row.pendientes), 0);
    const totalSupportRecords = supportResult.recordset.reduce((sum, row) => sum + Number(row.registros), 0);
    const supportInteractions = supportResult.recordset.reduce(
      (sum, row) => sum + num(row.interacciones_promedio) * Number(row.registros), 0
    );

    const cycles = [...new Set(optionsResult.recordset
      .map((row) => row.ciclo_academico).filter((value): value is number => value !== null))]
      .sort((a, b) => a - b);
    const shifts = [...new Set(optionsResult.recordset
      .map((row) => row.turno).filter((value): value is string => Boolean(value)))]
      .sort();

    return NextResponse.json({
      filters: { desde: from, hasta: to, ciclo: cycle, turno: shift },
      options: { ciclos: cycles, turnos: shifts },
      summary: {
        evaluacionesBRS: brsResult.recordset.reduce((sum, row) => sum + Number(row.evaluaciones), 0),
        promedioBRS: (() => {
          const count = brsResult.recordset.reduce((sum, row) => sum + Number(row.evaluaciones), 0);
          const total = brsResult.recordset.reduce((sum, row) => sum + num(row.valor) * Number(row.evaluaciones), 0);
          return count ? Number((total / count).toFixed(2)) : null;
        })(),
        promedioIntrusivos7Dias: (() => {
          const count = intrusiveResult.recordset.reduce((sum, row) => sum + Number(row.evaluaciones), 0);
          const total = intrusiveResult.recordset.reduce((sum, row) => sum + num(row.valor) * Number(row.evaluaciones), 0);
          return count ? Number((total / count).toFixed(2)) : null;
        })(),
        porcentajeMetas: percent(completed, completed + pending),
        interaccionesSocialesPromedio: totalSupportRecords
          ? Number((supportInteractions / totalSupportRecords).toFixed(2))
          : null,
        promedioPTGI21: (() => {
          const count = growthResult.recordset.reduce((sum, row) => sum + Number(row.evaluaciones), 0);
          const total = growthResult.recordset.reduce((sum, row) => sum + num(row.promedio) * Number(row.evaluaciones), 0);
          return count ? Number((total / count).toFixed(2)) : null;
        })(),
      },
      r1: {
        monthly: [...monthMap.values()].sort((a, b) => a.mes.localeCompare(b.mes)),
        sessions: sessionsResult.recordset.map((row) => ({ mes: row.mes, sesionesRealizadas: Number(row.sesiones) })),
        note: "BRS e intrusivos se presentan en series separadas; intrusivos usa exclusivamente el período de referencia de 7 días. Las sesiones se consultan como panel independiente.",
      },
      r2: {
        habits: habitResult.recordset.map((row) => ({
          mes: row.mes,
          habito: row.habito,
          intensidad: row.intensidad,
          diasRegistrados: num(row.dias_registrados),
          estudiantes: Number(row.estudiantes),
        })),
        associations,
        note: "Asociaciones exploratorias agregadas por estudiante, hábito e intensidad. No permiten inferir causalidad ni efectividad.",
      },
      r3: {
        goals: goalsResult.recordset.map((row) => ({
          mes: row.mes,
          categoria: row.categoria,
          cumplidas: num(row.cumplidas),
          pendientes: num(row.pendientes),
          porcentaje: row.porcentaje == null ? null : num(row.porcentaje),
        })),
        support: supportResult.recordset.map((row) => ({
          mes: row.mes,
          nivel: row.nivel,
          registros: Number(row.registros),
          estudiantes: Number(row.estudiantes),
          interaccionesPromedio: row.interacciones_promedio == null ? null : num(row.interacciones_promedio),
        })),
      },
      r4: {
        growth: growthResult.recordset.map((row) => ({
          mes: row.mes,
          codigoInstrumento: row.codigo_instrumento,
          version: row.version_instrumento,
          evaluaciones: Number(row.evaluaciones),
          promedio: row.promedio == null ? null : num(row.promedio),
        })),
        note: "PTGI-21 se presenta como medida complementaria independiente de BRS; no se generan subescalas ni semáforos clínicos.",
      },
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Error generando reportes BI desde Azure SQL:", error);
    return NextResponse.json({ error: "No se pudieron cargar los reportes BI." }, { status: 503 });
  }
}
