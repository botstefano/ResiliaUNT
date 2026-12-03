import "server-only";

import sql, { type ConnectionPool } from "mssql";
import type { AppProfile } from "@/lib/auth/context";
import { getAzureVisibleStudentIds, bindIntegerList } from "@/lib/azure-sql/access";
import { formatSqlDateTimePeru, todayInPeru } from "@/lib/dates";

type ChatStudent = {
  id_estudiante: number;
  codigo_universitario: string;
  nombre_visible: string;
  ciclo_academico: number | null;
  turno: string | null;
};

function dateShift(base: string, days: number): string {
  const date = new Date(base + "T12:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function asSqlDate(value: string): Date {
  return new Date(value + "T12:00:00.000Z");
}

function isoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function average(values: number[]): number | null {
  return values.length
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2))
    : null;
}

function percent(numerator: number, denominator: number): number | null {
  return denominator ? Number((numerator * 100 / denominator).toFixed(1)) : null;
}

function makeRequest(pool: ConnectionPool, ids: number[], periodDays: number) {
  const end = todayInPeru();
  const start = dateShift(end, -(periodDays - 1));
  const request = pool.request()
    .input("periodStart", sql.Date, asSqlDate(start))
    .input("periodEnd", sql.Date, asSqlDate(end));
  const studentList = bindIntegerList(request, "student", ids);
  return { request, studentList };
}

async function fetchAzureAnalytics(pool: ConnectionPool, ids: number[], periodDays: number) {
  if (!ids.length) {
    return {
      aggregate: {
        estudiantes: 0, estudiantesConEvaluacion: 0, resilienciaPromedio: null,
        pensamientosIntrusivosPromedio7Dias: null, cumplimientoMetasPct: null,
        interaccionesSocialesPromedio: null, ptgi21Promedio: null, ptgi21Evaluaciones: 0,
      },
      estudiantes: [], porCiclo: [], porTurno: [], tendenciaMensual: [], habitos: [],
      metas: { cumplidas: 0, pendientes: 0, porcentajeCumplimiento: null, porCategoria: [] },
      redApoyo: [],
      registrosHabitos: { total: 0, completados: 0, sinRegistroReciente: [] },
    };
  }

  const run = async <T>(query: string) => {
    const { request, studentList } = makeRequest(pool, ids, periodDays);
    return request.query<T>(query.replaceAll("__STUDENT_IDS__", studentList));
  };

  const rosterRequest = pool.request();
  const rosterIds = bindIntegerList(rosterRequest, "roster", ids);
  const [
    studentsResult,
    brsResult,
    brsByStudentResult,
    clinicalResult,
    goalsResult,
    goalsByCategoryResult,
    networkResult,
    networkByLevelResult,
    ptgiResult,
    habitsResult,
    habitParticipantsResult,
    latestHabitResult,
    brsTrendResult,
    intrusiveTrendResult,
  ] = await Promise.all([
    rosterRequest.query<ChatStudent>([
      "SELECT id_estudiante, codigo_universitario, nombre AS nombre_visible,",
      "ciclo_academico, turno",
      "FROM oltp_resiliencia.estudiante",
      "WHERE id_estudiante IN " + rosterIds,
      "AND activo = 1 AND codigo_universitario LIKE 'SYN-2026-%'",
      "ORDER BY ciclo_academico, turno, codigo_universitario;",
    ].join(" ")),
    run<{ promedio: number | string | null; evaluaciones: number; estudiantes: number }>([
      "SELECT AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(10,2))) AS promedio,",
      "COUNT_BIG(*) AS evaluaciones, COUNT(DISTINCT d.codigo_universitario) AS estudiantes",
      "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__);",
    ].join(" ")),
    run<{ codigo_universitario: string; fecha: Date | string; value: number | string | null }>([
      "WITH RankedBRS AS (",
      "SELECT d.codigo_universitario, t.fecha, f.puntaje_brs_promedio AS value,",
      "ROW_NUMBER() OVER (PARTITION BY d.codigo_universitario ORDER BY t.fecha DESC, f.id_evaluacion_brs_oltp DESC) AS rn",
      "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__)",
      ") SELECT codigo_universitario, fecha, value FROM RankedBRS WHERE rn = 1;",
    ].join(" ")),
    run<{ codigo_universitario: string; fecha: Date | string; value: number | string | null; periodo_referencia_dias: number }>([
      "SELECT d.codigo_universitario, t.fecha, f.pensamientos_intrusivos AS value,",
      "f.periodo_referencia_dias",
      "FROM datamart_resiliencia.fact_evaluacion_clinica AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd AND f.periodo_referencia_dias = 7",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__)",
      "ORDER BY t.fecha DESC;",
    ].join(" ")),
    run<{ completed: number | string | null; pending: number | string | null; records: number }>([
      "SELECT SUM(CAST(f.metas_cumplidas AS DECIMAL(18,2))) AS completed,",
      "SUM(CAST(f.metas_pendientes AS DECIMAL(18,2))) AS pending, COUNT_BIG(*) AS records",
      "FROM datamart_resiliencia.fact_metas AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__);",
    ].join(" ")),
    run<{ categoria: string; completed: number | string | null; pending: number | string | null }>([
      "SELECT c.categoria, SUM(CAST(f.metas_cumplidas AS DECIMAL(18,2))) AS completed,",
      "SUM(CAST(f.metas_pendientes AS DECIMAL(18,2))) AS pending",
      "FROM datamart_resiliencia.fact_metas AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "INNER JOIN datamart_resiliencia.dim_meta_categoria AS c ON c.meta_key = f.meta_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__)",
      "GROUP BY c.categoria ORDER BY c.categoria;",
    ].join(" ")),
    run<{ promedio: number | string | null; registros: number; estudiantes: number }>([
      "SELECT AVG(CAST(f.interacciones_sociales AS DECIMAL(10,2))) AS promedio,",
      "COUNT_BIG(*) AS registros, COUNT(DISTINCT f.estudiante_key) AS estudiantes",
      "FROM datamart_resiliencia.fact_red_apoyo AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__);",
    ].join(" ")),
    run<{ nivel: string; registros: number; interaccionesPromedio: number | string | null }>([
      "SELECT r.nivel, COUNT_BIG(*) AS registros,",
      "AVG(CAST(f.interacciones_sociales AS DECIMAL(10,2))) AS interaccionesPromedio",
      "FROM datamart_resiliencia.fact_red_apoyo AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "INNER JOIN datamart_resiliencia.dim_red_apoyo AS r ON r.red_key = f.red_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__)",
      "GROUP BY r.nivel ORDER BY r.nivel;",
    ].join(" ")),
    run<{ promedio: number | string | null; evaluaciones: number }>([
      "SELECT AVG(CAST(f.puntaje_total_cpt AS DECIMAL(10,2))) AS promedio,",
      "COUNT_BIG(*) AS evaluaciones",
      "FROM datamart_resiliencia.fact_crecimiento_postraumatico AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__);",
    ].join(" ")),
    run<{
      nombre: string; intensidad: string; registros: number;
      completados: number | string; ultimaFecha: Date | string | null;
    }>([
      "SELECT h.nombre, r.intensidad, COUNT_BIG(*) AS registros,",
      "SUM(CASE WHEN r.completado = 1 THEN 1 ELSE 0 END) AS completados,",
      "MAX(r.fecha) AS ultimaFecha",
      "FROM oltp_resiliencia.registro_habito AS r",
      "INNER JOIN oltp_resiliencia.habito AS h ON h.id_habito = r.id_habito",
      "WHERE r.fecha BETWEEN @periodStart AND @periodEnd AND h.activo = 1",
      "AND r.id_estudiante IN __STUDENT_IDS__",
      "GROUP BY h.nombre, r.intensidad ORDER BY h.nombre, r.intensidad;",
    ].join(" ")),
    run<{ nombre: string; participantes: number }>([
      "SELECT h.nombre, COUNT(DISTINCT r.id_estudiante) AS participantes",
      "FROM oltp_resiliencia.registro_habito AS r",
      "INNER JOIN oltp_resiliencia.habito AS h ON h.id_habito = r.id_habito",
      "WHERE r.fecha BETWEEN @periodStart AND @periodEnd AND h.activo = 1",
      "AND r.id_estudiante IN __STUDENT_IDS__",
      "GROUP BY h.nombre;",
    ].join(" ")),
    run<{ id_estudiante: number; ultimaFecha: Date | string | null }>([
      "SELECT r.id_estudiante, MAX(r.fecha) AS ultimaFecha",
      "FROM oltp_resiliencia.registro_habito AS r",
      "WHERE r.fecha BETWEEN @periodStart AND @periodEnd",
      "AND r.id_estudiante IN __STUDENT_IDS__ GROUP BY r.id_estudiante;",
    ].join(" ")),
    run<{ mes: string; promedio: number | string | null }>([
      "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
      "AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(10,2))) AS promedio",
      "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__)",
      "GROUP BY t.anio, t.mes ORDER BY t.anio, t.mes;",
    ].join(" ")),
    run<{ mes: string; promedio: number | string | null }>([
      "SELECT CONCAT(t.anio, '-', RIGHT(CONCAT('0', t.mes), 2)) AS mes,",
      "AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS promedio",
      "FROM datamart_resiliencia.fact_evaluacion_clinica AS f",
      "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
      "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
      "WHERE t.fecha BETWEEN @periodStart AND @periodEnd AND f.periodo_referencia_dias = 7",
      "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
      "WHERE e.codigo_universitario = d.codigo_universitario AND e.id_estudiante IN __STUDENT_IDS__)",
      "GROUP BY t.anio, t.mes ORDER BY t.anio, t.mes;",
    ].join(" ")),
  ]);

  const roster = studentsResult.recordset;
  const brs = brsResult.recordset[0];
  const brsByStudent = new Map<string, { fecha: string; value: number | null }>();
  for (const row of brsByStudentResult.recordset) {
    brsByStudent.set(row.codigo_universitario, {
      fecha: isoDate(row.fecha), value: row.value == null ? null : Number(row.value),
    });
  }
  const clinicalByStudent = new Map<string, { fecha: string; value: number | null }>();
  for (const row of clinicalResult.recordset) {
    if (!clinicalByStudent.has(row.codigo_universitario)) {
      clinicalByStudent.set(row.codigo_universitario, {
        fecha: isoDate(row.fecha), value: row.value == null ? null : Number(row.value),
      });
    }
  }

  const latestHabitByStudent = new Map<number, string>();
  for (const row of latestHabitResult.recordset) {
    if (row.ultimaFecha) latestHabitByStudent.set(Number(row.id_estudiante), isoDate(row.ultimaFecha));
  }
  const rosterWithMeasures = roster.map((student) => {
    const clinical = clinicalByStudent.get(student.codigo_universitario);
    const resilience = brsByStudent.get(student.codigo_universitario);
    return {
      codigo: student.codigo_universitario,
      nombre: student.nombre_visible,
      ciclo: student.ciclo_academico,
      turno: student.turno,
      resilienciaBRS: resilience?.value ?? null,
      fechaBRS: resilience?.fecha ?? null,
      pensamientosIntrusivos7Dias: clinical?.value ?? null,
      ultimaEvaluacionIntrusivos: clinical?.fecha ?? null,
      ultimoRegistroHabito: latestHabitByStudent.get(student.id_estudiante) ?? null,
    };
  });

  const goals = goalsResult.recordset[0];
  const completed = Number(goals?.completed ?? 0);
  const pending = Number(goals?.pending ?? 0);
  const habitGroups = new Map<string, {
    registros: number; completados: number;
    intensidad: Map<string, { registros: number; completados: number }>;
    ultimaFecha: string | null;
  }>();
  for (const row of habitsResult.recordset) {
    if (!habitGroups.has(row.nombre)) {
      habitGroups.set(row.nombre, {
        registros: 0, completados: 0, intensidad: new Map(), ultimaFecha: null,
      });
    }
    const group = habitGroups.get(row.nombre)!;
    const count = Number(row.registros);
    const done = Number(row.completados);
    group.registros += count;
    group.completados += done;
    const intensity = group.intensidad.get(row.intensidad) ?? { registros: 0, completados: 0 };
    intensity.registros += count;
    intensity.completados += done;
    group.intensidad.set(row.intensidad, intensity);
    if (row.ultimaFecha) {
      const value = isoDate(row.ultimaFecha);
      if (!group.ultimaFecha || value > group.ultimaFecha) group.ultimaFecha = value;
    }
  }
  const habitParticipants = new Map<string, number>(
    habitParticipantsResult.recordset.map((row) => [row.nombre, Number(row.participantes)])
  );
  const habitos = [...habitGroups.entries()].map(([nombre, value]) => ({
    nombre, registros: value.registros, completados: value.completados,
    participantes: habitParticipants.get(nombre) ?? 0,
    intensidad: [...value.intensidad.entries()].map(([nivel, stats]) => ({
      nivel, registros: stats.registros, completados: stats.completados,
    })),
    ultimaFecha: value.ultimaFecha,
    nota: "Datos descriptivos; no permiten inferir que un hábito cause cambios en resiliencia u otros indicadores.",
  })).sort((a, b) => b.registros - a.registros);

  const trendMap = new Map<string, { mes: string; resilienciaPromedio: number | null; pensamientosIntrusivosPromedio7Dias: number | null }>();
  for (const row of brsTrendResult.recordset) {
    trendMap.set(row.mes, {
      mes: row.mes,
      resilienciaPromedio: row.promedio == null ? null : Number(row.promedio),
      pensamientosIntrusivosPromedio7Dias: null,
    });
  }
  for (const row of intrusiveTrendResult.recordset) {
    const item = trendMap.get(row.mes) ?? {
      mes: row.mes, resilienciaPromedio: null, pensamientosIntrusivosPromedio7Dias: null,
    };
    item.pensamientosIntrusivosPromedio7Dias = row.promedio == null ? null : Number(row.promedio);
    trendMap.set(row.mes, item);
  }

  const currentDate = todayInPeru();
  const recentThreshold = dateShift(currentDate, -10);
  const missingHabit = rosterWithMeasures.filter((student) =>
    !student.ultimoRegistroHabito || student.ultimoRegistroHabito < recentThreshold
  );

  const byCycle = new Map<number, number>();
  const byShift = new Map<string, number>();
  for (const student of roster) {
    if (student.ciclo_academico !== null) {
      byCycle.set(student.ciclo_academico, (byCycle.get(student.ciclo_academico) ?? 0) + 1);
    }
    if (student.turno) byShift.set(student.turno, (byShift.get(student.turno) ?? 0) + 1);
  }

  const network = networkResult.recordset[0];
  const brsAverage = brs?.promedio == null ? null : Number(brs.promedio);
  const intrusiveAverage = clinicalResult.recordset.length
    ? average(clinicalResult.recordset.map((row) => Number(row.value)))
    : null;
  const supportAverage = network?.promedio == null ? null : Number(network.promedio);
  const ptgi = ptgiResult.recordset[0];

  return {
    aggregate: {
      estudiantes: roster.length,
      estudiantesConEvaluacion: Number(brs?.estudiantes ?? 0),
      resilienciaPromedio: brsAverage,
      pensamientosIntrusivosPromedio7Dias: intrusiveAverage,
      cumplimientoMetasPct: percent(completed, completed + pending),
      metasObservadas: Number(goals?.records ?? 0),
      interaccionesSocialesPromedio: supportAverage,
      registrosRedApoyo: Number(network?.registros ?? 0),
      ptgi21Promedio: ptgi?.promedio == null ? null : Number(ptgi.promedio),
      ptgi21Evaluaciones: Number(ptgi?.evaluaciones ?? 0),
    },
    estudiantes: rosterWithMeasures,
    porCiclo: [...byCycle.entries()].sort((a, b) => a[0] - b[0]).map(([ciclo, estudiantes]) => ({ ciclo, estudiantes })),
    porTurno: [...byShift.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([turno, estudiantes]) => ({ turno, estudiantes })),
    tendenciaMensual: [...trendMap.values()].sort((a, b) => a.mes.localeCompare(b.mes)).slice(-6),
    habitos,
    metas: {
      cumplidas: completed, pendientes: pending,
      porcentajeCumplimiento: percent(completed, completed + pending),
      porCategoria: goalsByCategoryResult.recordset.map((row) => ({
        categoria: row.categoria, cumplidas: Number(row.completed ?? 0), pendientes: Number(row.pending ?? 0),
      })),
    },
    redApoyo: networkByLevelResult.recordset.map((row) => ({
      nivel: row.nivel, registros: Number(row.registros),
      interaccionesPromedio: row.interaccionesPromedio == null ? null : Number(row.interaccionesPromedio),
    })),
    registrosHabitos: {
      total: habitsResult.recordset.reduce((sum, row) => sum + Number(row.registros), 0),
      completados: habitsResult.recordset.reduce((sum, row) => sum + Number(row.completados), 0),
      sinRegistroReciente: missingHabit,
    },
  };
}

export async function buildAzureTherapistContext(pool: ConnectionPool, profile: AppProfile) {
  if (profile.rol !== "terapeuta" || !profile.id_terapeuta || !profile.isDemo) {
    throw new Error("El perfil profesional no está habilitado para el asistente sintético.");
  }
  const therapist = await pool.request()
    .input("therapistId", sql.Int, profile.id_terapeuta)
    .query<{ nombre: string; codigo_terapeuta: string }>([
      "SELECT nombre, codigo_terapeuta FROM oltp_resiliencia.terapeuta",
      "WHERE id_terapeuta = @therapistId AND activo = 1 AND codigo_terapeuta LIKE 'SYN-TER-%';",
    ].join(" "));
  const therapistRow = therapist.recordset[0];
  if (!therapistRow) throw new Error("El perfil profesional no está habilitado para el asistente sintético.");

  const visibleIds = await getAzureVisibleStudentIds(pool, profile);
  const data = await fetchAzureAnalytics(pool, visibleIds, 180);
  return {
    rol: "terapeuta",
    terapeuta: therapistRow.nombre,
    alcance: "solo estudiantes sintéticos activos con asignación vigente al terapeuta autenticado",
    totalEstudiantes: data.aggregate.estudiantes,
    periodoAnalisisDias: 180,
    avisoAnalitico: "Datos descriptivos; una asociación no implica causalidad. No contiene diagnósticos ni clasificaciones clínicas.",
    datos: data,
  };
}

export async function buildAzureStudentContext(pool: ConnectionPool, profile: AppProfile) {
  if (profile.rol !== "estudiante" || !profile.id_estudiante || !profile.isDemo) {
    throw new Error("El perfil estudiantil no está habilitado para el asistente sintético.");
  }

  const result = await pool.request()
    .input("studentId", sql.Int, profile.id_estudiante)
    .query<ChatStudent>([
      "SELECT id_estudiante, codigo_universitario, nombre AS nombre_visible, ciclo_academico, turno",
      "FROM oltp_resiliencia.estudiante",
      "WHERE id_estudiante = @studentId AND activo = 1 AND codigo_universitario LIKE 'SYN-2026-%';",
    ].join(" "));
  const student = result.recordset[0];
  if (!student) throw new Error("El perfil estudiantil no está habilitado para el asistente sintético.");

  const data = await fetchAzureAnalytics(pool, [student.id_estudiante], 180);
  const { metas: indicadorMetasPeriodo, ...datosPersonalesSinMetas } = data;

  // Brújula debe consultar el listado OLTP real de metas personales, no
  // confundirlo con los conteos agregados del DataMart (KPI del período).
  const personalGoalsResult = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .query<{
      id_meta: number;
      categoria: string;
      descripcion: string;
      fecha_creacion: Date | string;
      fecha_objetivo: Date | string | null;
      estado: "Cumplida" | "Pendiente";
      fecha_estado: Date | string | null;
    }>(`
      SELECT
        m.id_meta,
        m.categoria,
        m.descripcion,
        m.fecha_creacion,
        m.fecha_objetivo,
        COALESCE(latest.estado, N'Pendiente') AS estado,
        latest.fecha AS fecha_estado
      FROM oltp_resiliencia.meta_personal AS m
      OUTER APPLY (
        SELECT TOP (1) r.estado, r.fecha
        FROM oltp_resiliencia.registro_meta AS r
        WHERE r.id_meta = m.id_meta
        ORDER BY r.fecha DESC, r.id_registro_meta DESC
      ) AS latest
      WHERE m.id_estudiante = @studentId
        AND m.activa = 1
      ORDER BY m.fecha_creacion DESC, m.id_meta DESC;
    `);

  const metasPersonalesItems = personalGoalsResult.recordset.map((goal) => ({
    id: Number(goal.id_meta),
    categoria: goal.categoria,
    descripcion: goal.descripcion,
    fechaCreacion: isoDate(goal.fecha_creacion),
    fechaObjetivo: goal.fecha_objetivo ? isoDate(goal.fecha_objetivo) : null,
    estado: goal.estado,
    fechaEstado: goal.fecha_estado ? isoDate(goal.fecha_estado) : null,
  }));
  const metasPersonalesCumplidas = metasPersonalesItems.filter((goal) => goal.estado === "Cumplida").length;
  const metasPersonalesPendientes = metasPersonalesItems.length - metasPersonalesCumplidas;
  const metasPersonales = {
    total: metasPersonalesItems.length,
    cumplidas: metasPersonalesCumplidas,
    pendientes: metasPersonalesPendientes,
    porcentajeCumplimiento: percent(metasPersonalesCumplidas, metasPersonalesItems.length),
    items: metasPersonalesItems,
    nota: "Listado actual de metas personales activas del estudiante autenticado. No mezclar con el KPI histórico del DataMart.",
  };

  const sessions = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .query<{ inicio: Date | string; modalidad: string; sala: string | null; terapeuta: string | null }>([
      "SELECT TOP (5) s.fecha_hora_inicio AS inicio, room.modalidad, room.nombre_sala AS sala, therapist.nombre AS terapeuta",
      "FROM oltp_resiliencia.sesion_terapia AS s",
      "INNER JOIN oltp_resiliencia.sala_terapia AS room ON room.id_sala = s.id_sala",
      "INNER JOIN oltp_resiliencia.terapeuta AS therapist ON therapist.id_terapeuta = s.id_terapeuta",
      "WHERE s.id_estudiante = @studentId AND s.estado = N'Programada'",
      "AND s.fecha_hora_inicio > SYSUTCDATETIME() ORDER BY s.fecha_hora_inicio;",
    ].join(" "));

  const assigned = await pool.request()
    .input("studentId", sql.Int, student.id_estudiante)
    .query<{ nombre: string }>([
      "SELECT DISTINCT t.nombre",
      "FROM oltp_resiliencia.terapeuta_estudiante AS a",
      "INNER JOIN oltp_resiliencia.terapeuta AS t ON t.id_terapeuta = a.id_terapeuta",
      "WHERE a.id_estudiante = @studentId AND a.activo = 1",
      "AND a.fecha_inicio <= CONVERT(DATE, SYSUTCDATETIME())",
      "AND (a.fecha_fin IS NULL OR a.fecha_fin >= CONVERT(DATE, SYSUTCDATETIME()))",
      "AND t.activo = 1 AND t.codigo_terapeuta LIKE 'SYN-TER-%';",
    ].join(" "));

  return {
    rol: "estudiante",
    estudiante: {
      nombre: student.nombre_visible, codigo: student.codigo_universitario,
      ciclo: student.ciclo_academico, turno: student.turno,
    },
    profesionalAsignado: assigned.recordset.map((row) => row.nombre),
    periodoAnalisisDias: 180,
    datosPersonalesEstructurados: {
      ...datosPersonalesSinMetas,
      indicadorMetasPeriodo,
    },
    metasPersonales,
    proximasSesiones: sessions.recordset.map((row) => ({
      // DATETIME2 is stored as UTC; Brújula must show the local Peru time.
      fechaHora: formatSqlDateTimePeru(
        row.inicio instanceof Date ? row.inicio.toISOString() : String(row.inicio),
      ),
      modalidad: row.modalidad,
      sala: row.sala ?? (row.modalidad === "Virtual" ? "Virtual" : "No especificada"),
      terapeuta: row.terapeuta ?? "Profesional asignado",
    })),
    limitaciones: [
      "Solo contiene indicadores estructurados de este estudiante.",
      "No contiene notas libres, historias clínicas, diagnósticos ni prescripciones.",
      "No se consulta ni se envía información de otros estudiantes.",
    ],
  };
}
