import { NextResponse } from "next/server";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureDashboardSummary } from "@/lib/azure-sql/dashboard";
import { getDashboardSummary } from "@/lib/analytics/dashboard";
import { getVisibleStudentIds } from "@/lib/analytics/scope";
import { todayInPeru } from "@/lib/dates";

export const dynamic = "force-dynamic";

const csvCell = (value: string | number | null) =>
  '"' + String(value ?? "").replaceAll('"', '""') + '"';

function toCsv(rows: Array<Array<string | number | null>>) {
  return "\uFEFF" + rows.map((row) => row.map((value) => csvCell(value ?? "")).join(",")).join("\r\n");
}

export async function GET() {
  const app = await getApplicationContext();
  if (!app.user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!app.profile || app.profile.rol === "pendiente") {
    return NextResponse.json({ error: "La cuenta no tiene un perfil habilitado." }, { status: 403 });
  }

  try {
    const today = todayInPeru();
    const [year, month] = today.split("-").map(Number);
    const firstDay = new Date(Date.UTC(year, month - 1 - 11, 1));
    const periodStart = firstDay.toISOString().slice(0, 10);

    if (app.backend === "azure") {
      const summary = await getAzureDashboardSummary(app.pool, app.profile);
      const rows: Array<Array<string | number | null>> = [
        ["Fecha de generación", today],
        ["Inicio del período", periodStart],
        ["Fin del período", today],
        [],
        ["Indicador", "Valor", "Unidad", "Base de cálculo"],
        ["KPI 1 - BRS promedio", summary.resilience, "Escala 1–5", "Medición BRS completada; n=" + summary.evaluationsCount],
        ["KPI 2 - Pensamientos intrusivos", summary.intrusivePer30Days, "Promedio por " + (summary.intrusiveReferenceDays ?? 7) + " días de referencia", "Solo registros con el mismo período de referencia"],
        ["KPI 3 - Cumplimiento de metas", summary.goalCompletionPct, "%", "Metas cumplidas / (cumplidas + pendientes); registros diarios n=" + summary.goalsCount],
        ["KPI 4 - Interacciones sociales", summary.interactionsAvg, "Interacciones promedio", "Registros diarios de red de apoyo n=" + summary.supportEvaluationsCount],
        [],
        ["Variables complementarias", "Valor", "Unidad", "Base de cálculo"],
        ["Registros de hábitos", summary.habitRecordsCount, "Registros", "Registros del DataMart en el período; no representa un porcentaje de cumplimiento"],
        ["MO-PTG-01 - PTGI-21 global", summary.ptgiAverage, "Escala 0-105", "Medida complementaria separada de BRS; n=" + summary.ptgiCount],
        [],
        ["Nota", "Indicadores descriptivos; no representan diagnósticos ni recomendaciones clínicas."],
        ["Alcance", "La consulta fue limitada por la identidad y las asignaciones del perfil autenticado."],
        ["Privacidad", "Este archivo contiene agregados y no incluye nombres, códigos universitarios ni identificadores personales."],
      ];
      return new NextResponse(toCsv(rows), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="resiliaunt-resumen-' + today + '.csv"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const visibleIds = await getVisibleStudentIds(
      app.supabase,
      app.profile.rol,
      app.profile.id_estudiante,
      app.profile.id_terapeuta,
    );
    const summary = await getDashboardSummary(app.supabase, visibleIds);
    const rows: Array<Array<string | number | null>> = [
      ["Fecha de generación", today],
      ["Inicio del período", periodStart],
      ["Fin del período", today],
      [],
      ["Indicador", "Valor", "Unidad", "Base de cálculo"],
      ["KPI 1 - Resiliencia", summary.resilience, "Puntaje promedio", "Última evaluación de cada estudiante; n=" + summary.evaluatedStudentsCount],
      ["KPI 2 - Pensamientos intrusivos", summary.intrusivePer30Days, "Frecuencia normalizada / 30 días", "Última evaluación de cada estudiante; n=" + summary.evaluatedStudentsCount],
      ["KPI 3 - Cumplimiento de metas", summary.goalCompletionPct, "%", "Último estado de cada meta; n=" + summary.goalsCount],
      ["KPI 4 - Red de apoyo activa", summary.activeSupportPct, "%", "Última valoración por estudiante; n=" + summary.supportStudentsCount],
      [],
      ["Variables complementarias", "Valor", "Unidad", "Base de cálculo"],
      ["Contactos activos promedio", summary.activeContactsAvg, "Contactos", "Última valoración por estudiante"],
      ["Interacciones sociales promedio", summary.interactionsAvg, "Interacciones", "Última valoración por estudiante"],
      ["Hábitos completados", summary.habitsCompletionPct, "%", "Registros diarios; n=" + summary.habitRecordsCount],
    ];

    if (app.profile.rol !== "estudiante") {
      rows.push(
        [],
        ["Asociaciones exploratorias", "Coeficiente r de Pearson", "Unidad", "Base de cálculo"],
        ["Hábitos - resiliencia", summary.habitResilienceCorrelation, "r", "Una observación agregada por estudiante; n=" + summary.habitAssociationStudents],
        ["Hábitos - pensamientos intrusivos", summary.habitIntrusiveCorrelation, "r", "Una observación agregada por estudiante; n=" + summary.habitAssociationStudents],
      );
    }

    rows.push(
      [],
      ["Nota", "Indicadores descriptivos; no representan diagnósticos ni recomendaciones clínicas."],
      ["Privacidad", "Este archivo contiene solo agregados; no incluye nombres, códigos universitarios ni UUID."],
    );

    return new NextResponse(toCsv(rows), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="resiliaunt-resumen-' + today + '.csv"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("No se pudo generar el informe ResiliaUNT:", error);
    return NextResponse.json({ error: "No se pudo generar el informe. Revisa la conexión al DataMart." }, { status: 500 });
  }
}
