import MetricCard from "@/components/metric-card";
import DashboardChart from "@/components/dashboard-chart";
import { getApplicationContext } from "@/lib/azure-sql/app-context";
import { getAzureDashboardSummary } from "@/lib/azure-sql/dashboard";
import { emptyDashboard, type DashboardSummary } from "@/lib/analytics/dashboard";

const format = (value: number | null, suffix = "") => value === null ? "—" : value.toFixed(1) + suffix;

export default async function PortalHomePage() {
  const app = await getApplicationContext();
  const profile = app.profile;
  let summary: DashboardSummary & { intrusiveReferenceDays?: number | null; ptgiAverage?: number | null; ptgiCount?: number } = emptyDashboard;
  let loadError = "";
  try {
    if (app.backend === "azure") {
      summary = await getAzureDashboardSummary(app.pool, app.profile);
    } else {
      const { getDashboardSummary } = await import("@/lib/analytics/dashboard");
      const { getVisibleStudentIds } = await import("@/lib/analytics/scope");
      const visibleIds = profile
        ? await getVisibleStudentIds(app.supabase, profile.rol, profile.id_estudiante, profile.id_terapeuta)
        : [];
      summary = await getDashboardSummary(app.supabase, visibleIds);
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : "No se pudo cargar el resumen.";
  }

  const isStudent = profile?.rol === "estudiante";
  const isAzure = app.backend === "azure";
  const intrusiveNote = isAzure
    ? "Promedio del período de referencia de " + (summary.intrusiveReferenceDays ?? 7) + " días; no se normaliza a 30 días"
    : "Frecuencia promedio normalizada a 30 días";
  return (
    <>
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-700">{isStudent ? "Mi espacio" : "Panel de seguimiento"}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{isStudent ? "Mi progreso" : "Resumen general"}</h1>
          <p className="mt-2 text-sm text-muted">Indicadores descriptivos del período móvil de 12 meses. Los datos visibles dependen de tu perfil y asignaciones.</p>
        </div>
        <a href="/api/reports/export" download
          className="inline-flex items-center rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-brand-700 shadow-soft hover:bg-canvas">
          Descargar resumen CSV
        </a>
      </div>

      {loadError && <div role="alert" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        {loadError} Revisa la conexión y los permisos del backend de datos configurado.
      </div>}

      <section aria-label="Indicadores oficiales" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={isAzure ? "BRS promedio (1–5)" : "Índice de resiliencia"} value={format(summary.resilience)} note={summary.evaluatedStudentsCount + " estudiantes · " + summary.evaluationsCount + " evaluaciones; cada estudiante cuenta una vez"} />
        <MetricCard label="Pensamientos intrusivos" value={format(summary.intrusivePer30Days)} note={intrusiveNote} accent="bg-amber-500" />
        <MetricCard label="Cumplimiento de metas" value={format(summary.goalCompletionPct, "%")} note={isAzure ? summary.goalsCount + " registros diarios de metas en el período" : summary.goalsCount + " metas con estado observado en el período"} accent="bg-indigo-500" />
        <MetricCard label={isAzure ? "Interacciones sociales promedio" : "Red de apoyo activa"} value={isAzure ? format(summary.interactionsAvg) : format(summary.activeSupportPct, "%")} note={isAzure ? summary.supportEvaluationsCount + " registros diarios" : summary.supportStudentsCount + " estudiantes · última valoración de cada uno en el período"} accent="bg-sky-500" />
      </section>

      <div className="mt-7 grid gap-5 xl:grid-cols-[1.6fr_1fr]">
        <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <div className="mb-4">
            <h2 className="font-semibold">Evolución de indicadores</h2>
            <p className="mt-1 text-xs text-muted">{isAzure ? "BRS y pensamientos intrusivos se presentan por separado y respetan sus escalas y períodos de referencia." : "Promedios mensuales primero por estudiante y mes, luego entre estudiantes. Las series usan escalas distintas y ejes independientes."}</p>
          </div>
          <DashboardChart data={summary.trend} variant={isAzure ? "azure" : "legacy"} />
        </section>
        <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <h2 className="font-semibold">Variables complementarias</h2>
          <p className="mt-1 text-xs text-muted">No constituyen KPI oficiales adicionales.</p>
          <div className="mt-7 space-y-6">
            {!isAzure && <div><p className="text-sm text-muted">Contactos activos promedio</p><p className="mt-1 text-2xl font-semibold">{format(summary.activeContactsAvg)}</p></div>}
            <div className="h-px bg-line" />
            {!isAzure && <div><p className="text-sm text-muted">Interacciones sociales promedio</p><p className="mt-1 text-2xl font-semibold">{format(summary.interactionsAvg)}</p></div>}
            {!isAzure && <div className="h-px bg-line" />}
            <div>
              <p className="text-sm text-muted">Registros de hábitos</p>
              <p className="mt-1 text-2xl font-semibold">{isAzure ? "—" : format(summary.habitsCompletionPct, "%")}</p>
              <p className="mt-1 text-xs text-muted">{summary.habitRecordsCount} registros de hábitos en el período</p>
            </div>
            {isAzure && (
              <>
                <div className="h-px bg-line" />
                <div>
                  <p className="text-sm text-muted">MO-PTG-01 · PTGI-21 global</p>
                  <p className="mt-1 text-2xl font-semibold">{format(summary.ptgiAverage ?? null)}</p>
                  <p className="mt-1 text-xs text-muted">Escala 0–105 · {summary.ptgiCount ?? 0} evaluaciones · medida complementaria separada de BRS</p>
                </div>
              </>
            )}
            <div className="rounded-xl bg-canvas p-4 text-xs leading-5 text-muted">Hábitos, contactos e interacciones son variables complementarias, no KPI oficiales. Una asociación estadística no demuestra que un hábito cause un cambio en los otros indicadores.</div>
          </div>
        </section>
      </div>
      {!isStudent && !isAzure && (
        <section className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
          <div className="mb-5">
            <p className="text-sm font-medium text-brand-700">Analítica exploratoria</p>
            <h2 className="mt-1 text-lg font-semibold">Relación entre hábitos e indicadores</h2>
            <p className="mt-1 text-xs leading-5 text-muted">
              Correlación de Pearson entre promedios del período por estudiante, calculados a partir de los meses en que existen registros de hábitos y evaluación clínica. Se requieren al menos 10 estudiantes para mostrar un coeficiente.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <article className="rounded-xl bg-canvas p-4">
              <p className="text-sm text-muted">Hábitos ↔ resiliencia</p>
              <p className="mt-2 text-3xl font-semibold tabular-nums">
                {summary.habitResilienceCorrelation === null ? "—" : summary.habitResilienceCorrelation.toFixed(2)}
              </p>
              <p className="mt-1 text-xs text-muted">Coeficiente r de Pearson</p>
            </article>
            <article className="rounded-xl bg-canvas p-4">
              <p className="text-sm text-muted">Hábitos ↔ pensamientos intrusivos</p>
              <p className="mt-2 text-3xl font-semibold tabular-nums">
                {summary.habitIntrusiveCorrelation === null ? "—" : summary.habitIntrusiveCorrelation.toFixed(2)}
              </p>
              <p className="mt-1 text-xs text-muted">Coeficiente r de Pearson</p>
            </article>
          </div>
          <p className="mt-4 text-xs leading-5 text-muted">
            {summary.habitAssociationStudents < 10
              ? "Hay " + summary.habitAssociationStudents + " estudiantes con datos emparejados; aún no se alcanza el mínimo de 10."
              : summary.habitResilienceCorrelation === null && summary.habitIntrusiveCorrelation === null
                ? "La correlación no es calculable con estos datos (por ejemplo, por falta de variabilidad)."
                : "Base: " + summary.habitAssociationStudents + " estudiantes, una observación agregada por persona."}
            {" "}Es una asociación descriptiva: no demuestra causalidad ni sustituye una evaluación profesional.
          </p>
        </section>
      )}

      <p className="mt-6 text-xs leading-5 text-muted">ResiliaUNT es una herramienta de seguimiento y apoyo. No realiza diagnósticos, no interpreta síntomas individuales y no sustituye la atención de profesionales.</p>
    </>
  );
}
