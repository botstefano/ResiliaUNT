import { NextResponse } from "next/server";
import sql from "mssql";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureVisibleStudentIds, bindIntegerList } from "@/lib/azure-sql/access";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { todayInPeru } from "@/lib/dates";

export const dynamic = "force-dynamic";

type StudentRow = {
  id_estudiante: number;
  codigo_universitario: string;
  nombre: string;
  ciclo_academico: number | null;
  turno: string | null;
};

type BrsRow = {
  codigo_universitario: string;
  fecha: Date | string;
  score: number | string;
  orden: number;
};

type IntrusiveRow = {
  codigo_universitario: string;
  fecha: Date | string;
  promedio_diario: number | string;
};

type HabitRow = {
  id_estudiante: number;
  dias_recientes: number | string;
  dias_historicos_90: number | string;
};

type Signal = {
  code: "BRS_DESCENSO" | "INTRUSIVOS_7D" | "REGISTRO_HABITOS";
  title: string;
  detail: string;
  referenceDate?: string;
};

function isoDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function number(value: number | string | null | undefined): number {
  return value == null ? 0 : Number(value);
}

function dateForSql(date: string): Date {
  return new Date(date + "T12:00:00.000Z");
}

function displayNumber(value: number, decimals = 2): string {
  return value.toLocaleString("es-PE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export async function GET() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (app.backend !== "azure" || !app.profile || app.profile.rol !== "terapeuta" || !app.profile.id_terapeuta) {
    return NextResponse.json({ error: "El motor de alertas está disponible para terapeutas con sesión Azure." }, { status: 403 });
  }

  try {
    const pool = await getAzureSqlPool();
    const studentIds = await getAzureVisibleStudentIds(pool, app.profile);
    if (!studentIds.length) {
      return NextResponse.json({
        alerts: [],
        studentsReviewed: 0,
        generatedAt: new Date().toISOString(),
        method: "Sin estudiantes activos en la cartera asignada.",
      }, { headers: { "Cache-Control": "no-store, private" } });
    }

    const today = todayInPeru();
    const request = () => {
      const query = pool.request().input("today", sql.Date, dateForSql(today));
      const ids = bindIntegerList(query, "student", studentIds);
      return { query, ids };
    };

    const [studentsResult, brsResult, intrusiveResult, habitsResult] = await Promise.all([
      (() => {
        const { query, ids } = request();
        return query.query<StudentRow>([
          "SELECT id_estudiante, codigo_universitario, nombre,",
          "ciclo_academico, turno",
          "FROM oltp_resiliencia.estudiante",
          "WHERE id_estudiante IN " + ids,
          "AND activo = 1 AND codigo_universitario LIKE 'SYN-2026-%'",
          "ORDER BY nombre;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = request();
        return query.query<BrsRow>([
          "WITH RankedBRS AS (",
          "SELECT d.codigo_universitario, t.fecha, f.puntaje_brs_promedio AS score,",
          "ROW_NUMBER() OVER (PARTITION BY d.codigo_universitario",
          "ORDER BY t.fecha DESC, f.id_evaluacion_brs_oltp DESC) AS orden",
          "FROM datamart_resiliencia.fact_evaluacion_resiliencia AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "WHERE t.fecha <= @today",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario",
          "AND e.id_estudiante IN " + ids + " AND e.activo = 1",
          "AND e.codigo_universitario LIKE 'SYN-2026-%')",
          ")",
          "SELECT codigo_universitario, fecha, score, orden",
          "FROM RankedBRS WHERE orden <= 2;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = request();
        return query.query<IntrusiveRow>([
          "WITH RankedIntrusives AS (",
          "SELECT d.codigo_universitario, t.fecha, f.pensamientos_intrusivos AS promedio_diario,",
          "ROW_NUMBER() OVER (PARTITION BY d.codigo_universitario",
          "ORDER BY t.fecha DESC, f.id_evaluacion_oltp DESC) AS orden",
          "FROM datamart_resiliencia.fact_evaluacion_clinica AS f",
          "INNER JOIN datamart_resiliencia.dim_tiempo AS t ON t.tiempo_key = f.tiempo_key",
          "INNER JOIN datamart_resiliencia.dim_estudiante AS d ON d.estudiante_key = f.estudiante_key",
          "WHERE f.periodo_referencia_dias = 7 AND t.fecha <= @today",
          "AND EXISTS (SELECT 1 FROM oltp_resiliencia.estudiante AS e",
          "WHERE e.codigo_universitario = d.codigo_universitario",
          "AND e.id_estudiante IN " + ids + " AND e.activo = 1",
          "AND e.codigo_universitario LIKE 'SYN-2026-%')",
          ")",
          "SELECT codigo_universitario, fecha, promedio_diario",
          "FROM RankedIntrusives WHERE orden = 1;",
        ].join(" "));
      })(),
      (() => {
        const { query, ids } = request();
        return query.query<HabitRow>([
          "SELECT r.id_estudiante,",
          "COUNT(DISTINCT CASE",
          "  WHEN r.fecha >= DATEADD(DAY, -29, @today) AND r.fecha <= @today THEN r.fecha",
          "END) AS dias_recientes,",
          "COUNT(DISTINCT CASE",
          "  WHEN r.fecha >= DATEADD(DAY, -119, @today)",
          "   AND r.fecha < DATEADD(DAY, -29, @today) THEN r.fecha",
          "END) AS dias_historicos_90",
          "FROM oltp_resiliencia.registro_habito AS r",
          "INNER JOIN oltp_resiliencia.estudiante AS e ON e.id_estudiante = r.id_estudiante",
          "WHERE r.id_estudiante IN " + ids,
          "AND e.activo = 1 AND e.codigo_universitario LIKE 'SYN-2026-%'",
          "AND r.fecha >= DATEADD(DAY, -119, @today) AND r.fecha <= @today",
          "GROUP BY r.id_estudiante;",
        ].join(" "));
      })(),
    ]);

    const students = studentsResult.recordset;
    const brsByStudent = new Map<string, BrsRow[]>();
    for (const row of brsResult.recordset) {
      const rows = brsByStudent.get(row.codigo_universitario) ?? [];
      rows.push(row);
      brsByStudent.set(row.codigo_universitario, rows);
    }
    const intrusiveByStudent = new Map<string, IntrusiveRow>();
    for (const row of intrusiveResult.recordset) {
      intrusiveByStudent.set(row.codigo_universitario, row);
    }
    const habitsByStudent = new Map<number, HabitRow>();
    for (const row of habitsResult.recordset) {
      habitsByStudent.set(Number(row.id_estudiante), row);
    }

    const alerts = students.flatMap((student) => {
      const signals: Signal[] = [];
      const brsRows = brsByStudent.get(student.codigo_universitario) ?? [];
      const currentBrs = brsRows.find((row) => Number(row.orden) === 1);
      const previousBrs = brsRows.find((row) => Number(row.orden) === 2);

      if (currentBrs && previousBrs) {
        const currentScore = number(currentBrs.score);
        const previousScore = number(previousBrs.score);
        const decline = previousScore - currentScore;
        if (decline >= 0.5) {
          signals.push({
            code: "BRS_DESCENSO",
            title: "Descenso de resiliencia BRS",
            detail: "BRS pasó de " + displayNumber(previousScore) + " a " +
              displayNumber(currentScore) + " (descenso de " + displayNumber(decline) + " puntos).",
            referenceDate: isoDate(currentBrs.fecha),
          });
        }
      }

      const intrusive = intrusiveByStudent.get(student.codigo_universitario);
      if (intrusive && number(intrusive.promedio_diario) > 5) {
        signals.push({
          code: "INTRUSIVOS_7D",
          title: "Pensamientos intrusivos por encima del umbral provisional",
          detail: displayNumber(number(intrusive.promedio_diario)) +
            " por día en la última evaluación con referencia de 7 días.",
          referenceDate: isoDate(intrusive.fecha),
        });
      }

      const habit = habitsByStudent.get(student.id_estudiante);
      if (habit) {
        const recentDays = number(habit.dias_recientes);
        const historical90 = number(habit.dias_historicos_90);
        const historicalPer30 = historical90 / 3;
        if (historicalPer30 > 0 && recentDays < historicalPer30 * 0.5) {
          signals.push({
            code: "REGISTRO_HABITOS",
            title: "Menor frecuencia de registro de hábitos",
            detail: recentDays + " días registrados en los últimos 30; por debajo del 50% de la media histórica comparable (" +
              displayNumber(historicalPer30, 1) + " días por cada 30, calculada sobre los 90 días anteriores).",
          });
        }
      }

      if (signals.length < 2) return [];
      return [{
        id_estudiante: student.id_estudiante,
        codigo_universitario: student.codigo_universitario,
        nombre: student.nombre,
        ciclo_academico: student.ciclo_academico,
        turno: student.turno,
        señales: signals,
        señales_activas: signals.length,
        prioridad: "Revisión prioritaria" as const,
      }];
    });

    return NextResponse.json({
      alerts,
      studentsReviewed: students.length,
      studentsWithPriority: alerts.length,
      generatedAt: new Date().toISOString(),
      thresholds: {
        brsDecline: "≥ 0.5 puntos frente a la evaluación comparable anterior",
        intrusiveDailyAverage: "> 5 por día; última evaluación con referencia de 7 días",
        habitLogging: "< 50% de la media personal comparable",
        minimumSignals: 2,
      },
      method: "Se genera Revisión prioritaria cuando coinciden al menos 2 de 3 reglas. Para hábitos se comparan los días distintos registrados en los últimos 30 días con la media mensual equivalente de los 90 días anteriores. Con varios hábitos en un mismo día, ese día cuenta una sola vez.",
      caveat: "Umbrales operativos provisionales para revisión profesional; no son diagnósticos, predicciones ni decisiones clínicas automáticas.",
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Error calculando alertas tempranas en Azure SQL:", error);
    return NextResponse.json({ error: "No se pudieron calcular las alertas tempranas." }, { status: 503 });
  }
}
