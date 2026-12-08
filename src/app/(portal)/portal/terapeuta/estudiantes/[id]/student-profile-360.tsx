"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import MetricCard from "@/components/metric-card";
import IndicatorStatusBadge from "@/components/indicator-status-badge";
import DashboardChart from "@/components/dashboard-chart";
import { formatSqlDateOnly, formatSqlDateTimePeru } from "@/lib/dates";
import { indicatorStatus, lowerIsBetterPercentage, scaleToPercentage, targetAttainmentPercentage } from "@/lib/analytics/kpi";

type ProfileData = {
  student: { id_estudiante: number; codigo_universitario: string; nombre_visible: string; ciclo_academico: number | null; turno: string | null };
  evaluations: Array<{ fecha: string; indice_resiliencia?: number; pensamientos_intrusivos: number; periodo_referencia_dias: number; cantidad_sesiones?: number }>;
  brs?: Array<{
    id_evaluacion_brs: number;
    fecha: string;
    puntaje_brs_promedio: number;
    estado_evaluacion: string;
    consentimiento_registrado: boolean;
    version_instrumento: string;
    respuestas: number;
  }>;
  brsAssessments?: Array<{
    id_evaluacion_brs: number;
    fecha: string;
    puntaje_brs_promedio: number;
    estado_evaluacion: string;
    consentimiento_registrado: boolean;
    version_instrumento: string;
    respuestas: number;
  }>;
  ptgiAssessments?: Array<{
    id_evaluacion_cpt: number;
    fecha: string;
    puntaje_total_cpt: number | null;
    estado_evaluacion: string;
    consentimiento_registrado: boolean;
    id_terapeuta: number | null;
    version_instrumento: string;
    respuestas: number;
  }>;
  habits: Array<{ fecha: string; nombre_habito: string; intensidad: string; completado: boolean }>;
  goals: Array<{ id_meta: number; categoria: string; descripcion: string; fecha_objetivo: string | null; ultimo_estado: string; fecha_estado: string | null }>;
  networks: Array<{ fecha: string; red_apoyo_activa?: boolean; nivel_apoyo?: string | null; contactos_activos: number; interacciones_sociales: number }>;
  sessions: Array<{ inicio: string; estado: string; modalidad: string }>;
};

const avg = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const fmt = (value: number | null, suffix = "") => value === null ? "—" : value.toFixed(1) + suffix;
const fmtPct = (value: number | null) => fmt(value, "%");

export default function StudentProfile360({ studentId, canManage = false }: { studentId: string; canManage?: boolean }) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  async function reloadProfile() {
    const response = await fetch("/api/therapist/students/" + encodeURIComponent(studentId), { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No se pudo abrir el perfil.");
    setData(result);
  }

  useEffect(() => {
    reloadProfile()
      .catch((err) => setError(err instanceof Error ? err.message : "Error de conexión."))
      .finally(() => setLoading(false));
  }, [studentId]);

  async function authorizePtgi() {
    setActionBusy(true);
    setActionMessage("");
    setActionError("");
    try {
      const response = await fetch("/api/therapist/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: Number(studentId) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo autorizar PTGI-21.");
      setActionMessage(result.message || "Autorización registrada.");
      await reloadProfile();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo registrar la autorización.");
    } finally {
      setActionBusy(false);
    }
  }

  async function validateAssessment(code: "BRS-6" | "PTGI-21", evaluationId: number) {
    setActionBusy(true);
    setActionMessage("");
    setActionError("");
    try {
      const response = await fetch("/api/therapist/assessments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, evaluationId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo revisar la evaluación.");
      setActionMessage(result.message || "Revisión registrada.");
      await reloadProfile();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "No se pudo revisar la evaluación.");
    } finally {
      setActionBusy(false);
    }
  }

  const trend = useMemo(() => {
    if (!data) return [];
    const grouped = new Map<string, { resilience: number[]; intrusive: number[] }>();
    (data.brs ?? []).filter((row) => row.estado_evaluacion === "Validada").forEach((row) => {
      const key = row.fecha.slice(0, 7);
      const item = grouped.get(key) ?? { resilience: [], intrusive: [] };
      item.resilience.push(Number(row.puntaje_brs_promedio));
      grouped.set(key, item);
    });
    data.evaluations.filter((row) => Number(row.periodo_referencia_dias) === 7).forEach((row) => {
      const key = row.fecha.slice(0, 7);
      const item = grouped.get(key) ?? { resilience: [], intrusive: [] };
      item.intrusive.push(Number(row.pensamientos_intrusivos));
      grouped.set(key, item);
    });
    if (!data.brs?.length) {
      data.evaluations.forEach((row) => {
        if (row.indice_resiliencia === undefined) return;
        const key = row.fecha.slice(0, 7);
        const item = grouped.get(key) ?? { resilience: [], intrusive: [] };
        item.resilience.push(Number(row.indice_resiliencia));
        item.intrusive.push((Number(row.pensamientos_intrusivos) / Math.max(1, row.periodo_referencia_dias)) * 30);
        grouped.set(key, item);
      });
    }
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => ({
      month: key.slice(5, 7) + "/" + key.slice(2, 4),
      resilience: avg(item.resilience),
      intrusive: avg(item.intrusive),
    }));
  }, [data]);

  if (loading) return <p className="text-sm text-muted">Cargando Perfil 360...</p>;
  if (error || !data) return <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{error || "Perfil no disponible."}</div>;

  const latestNetwork = data.networks[0];
  const isAzure = Array.isArray(data.brs);
  const brsAssessments = data.brsAssessments ?? data.brs ?? [];
  const ptgiAssessments = data.ptgiAssessments ?? [];
  const brsValidated = (data.brs ?? []).filter((row) =>
    row.estado_evaluacion === "Validada" && row.puntaje_brs_promedio !== null
  );
  const ptgiPending = ptgiAssessments.some((row) =>
    row.estado_evaluacion === "Incompleta" && row.id_terapeuta !== null && Number(row.respuestas) === 0
  );
  const ptgiValidated = ptgiAssessments.filter((row) =>
    row.estado_evaluacion === "Validada" && row.puntaje_total_cpt !== null
  );
  const ptgiAverage = avg(ptgiValidated.map((row) => Number(row.puntaje_total_cpt)));
  const brsAverage = isAzure
    ? avg(brsValidated.map((row) => Number(row.puntaje_brs_promedio)))
    : avg(data.evaluations.map((row) => Number(row.indice_resiliencia ?? 0)));
  const intrusiveAverage = isAzure
    ? avg(data.evaluations.filter((row) => Number(row.periodo_referencia_dias) === 7).map((row) => Number(row.pensamientos_intrusivos)))
    : avg(data.evaluations.map((row) => (Number(row.pensamientos_intrusivos) / Math.max(1, row.periodo_referencia_dias)) * 30));
  const goalDone = data.goals.filter((goal) => goal.ultimo_estado === "Cumplida").length;
  const goalPct = data.goals.length ? (goalDone / data.goals.length) * 100 : null;
  const resiliencePct = isAzure
    ? scaleToPercentage(brsAverage, 1, 5)
    : scaleToPercentage(brsAverage, 0, 100);
  const intrusivePct = isAzure
    ? lowerIsBetterPercentage(intrusiveAverage, 5)
    : lowerIsBetterPercentage(intrusiveAverage, 150);
  const supportInteractions = latestNetwork ? Number(latestNetwork.interacciones_sociales) : null;
  const supportPct = targetAttainmentPercentage(supportInteractions, 5);
  const ptgiPct = scaleToPercentage(ptgiAverage, 0, 105);
  const resilienceStatus = indicatorStatus(resiliencePct, "resilience");
  const intrusiveStatus = indicatorStatus(intrusivePct, "operational");
  const goalsStatus = indicatorStatus(goalPct, "operational");
  const supportStatus = indicatorStatus(supportPct, "operational");
  const ptgiStatus = indicatorStatus(ptgiPct, "resilience");
  const supportDescription = latestNetwork
    ? "Último registro: " + supportInteractions + " interacciones · nivel percibido: " + (latestNetwork.nivel_apoyo ?? (latestNetwork.red_apoyo_activa ? "Activa" : "No activa")) + " · referencia operativa: 5"
    : "Sin registros de interacciones sociales";

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/portal/terapeuta" className="text-sm font-medium text-brand-700 hover:underline">← Volver al seguimiento</Link>
          <p className="mt-4 text-sm font-medium text-brand-700">Perfil 360 · estudiante asignado</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{data.student.nombre_visible}</h1>
          <p className="mt-2 text-sm text-muted">{data.student.codigo_universitario} · Ciclo {data.student.ciclo_academico ?? "—"} · {data.student.turno ?? "—"}</p>
        </div>
        <span className="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700">Acceso autorizado por asignación</span>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard status={resilienceStatus} label="Resiliencia · equivalencia porcentual" value={fmtPct(resiliencePct)} note={(isAzure ? "BRS original: " + fmt(brsAverage) + " / 5 · rango 1–5" : "Valor original: " + fmt(brsAverage) + " / 100") + (isAzure ? " · " + brsValidated.length + " mediciones validadas" : " · " + data.evaluations.length + " evaluaciones")} />
        <MetricCard status={intrusiveStatus} label="Índice favorable · pensamientos intrusivos" value={fmtPct(intrusivePct)} note={"Valor original: " + fmt(intrusiveAverage) + (isAzure ? " · referencia de 7 días" : " por 30 días") + " · referencia operativa: 5 por período (Azure) o 150 por 30 días"} accent="bg-amber-500" />
        <MetricCard status={goalsStatus} label="Metas personales cumplidas" value={fmtPct(goalPct)} note={goalDone + " de " + data.goals.length + " metas activas en estado Cumplida"} accent="bg-indigo-500" />
        <MetricCard status={supportStatus} label="Red de apoyo · interacciones" value={fmtPct(supportPct)} note={supportDescription} accent="bg-sky-500" />
      </section>
      <p className="mt-2 text-xs leading-5 text-muted">Los estados son clasificaciones descriptivas de los rangos del informe; no constituyen puntos de corte clínicos ni diagnósticos.</p>

      <section className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
        <h2 className="font-semibold">Tendencia de indicadores</h2>
        <p className="mt-1 text-xs text-muted">La tendencia está expresada en porcentajes de referencia; al pasar el cursor se conservan los valores originales y sus escalas.</p>
        <div className="mt-4"><DashboardChart data={trend} variant={isAzure ? "azure" : "legacy"} /></div>
      </section>

      {isAzure && (
        <section className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Instrumentos de evaluación</h2>
              <p className="mt-1 text-xs leading-5 text-muted">
                Las respuestas completas requieren revisión profesional antes de incorporarse al DataMart. Esta vista opera únicamente con instrumentos sintéticos de prueba.
              </p>
            </div>
            {canManage && data.student.codigo_universitario.startsWith("SYN-2026-") && (
              <button type="button" disabled={actionBusy || ptgiPending} onClick={authorizePtgi}
                className="rounded-xl border border-brand-600 px-3 py-2 text-xs font-semibold text-brand-700 disabled:opacity-50">
                {ptgiPending ? "PTGI-21 ya autorizada" : "Autorizar PTGI-21"}
              </button>
            )}
          </div>

          {actionMessage && <p role="status" className="mt-4 rounded-lg bg-teal-50 p-3 text-xs text-teal-800">{actionMessage}</p>}
          {actionError && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-xs text-red-700">{actionError}</p>}

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold">BRS-6 · Resiliencia</h3>
              <p className="mt-1 text-xs text-muted">{brsAssessments.length} aplicaciones registradas</p>
              <div className="mt-3 space-y-3">
                {brsAssessments.length ? brsAssessments.map((row) => (
                  <article key={row.id_evaluacion_brs} className="rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">{formatSqlDateOnly(row.fecha)}</p>
                      <span className="rounded-full bg-canvas px-2.5 py-1 text-[11px] text-muted">{row.estado_evaluacion}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted">{row.version_instrumento} · {row.respuestas}/6 respuestas</p>
                    <p className="mt-2 text-sm font-semibold tabular-nums">
                      {row.estado_evaluacion === "Validada" ? fmtPct(scaleToPercentage(Number(row.puntaje_brs_promedio), 1, 5)) + " · equivalente" : "Pendiente de revisión"}
                    </p>
                    {row.estado_evaluacion === "Validada" && (
                      <>
                        <p className="mt-1 text-xs text-muted">Puntaje original: {Number(row.puntaje_brs_promedio).toFixed(2)} / 5</p>
                        <div className="mt-2"><IndicatorStatusBadge status={indicatorStatus(scaleToPercentage(Number(row.puntaje_brs_promedio), 1, 5), "resilience")} /></div>
                      </>
                    )}
                    {canManage && row.estado_evaluacion === "Completa" && row.consentimiento_registrado && Number(row.respuestas) === 6 && (
                      <button type="button" disabled={actionBusy} onClick={() => validateAssessment("BRS-6", row.id_evaluacion_brs)}
                        className="mt-3 rounded-lg bg-brand-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                        Revisar y validar
                      </button>
                    )}
                  </article>
                )) : <p className="text-xs text-muted">Sin aplicaciones BRS registradas.</p>}
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold">PTGI-21 · Crecimiento postraumático</h3>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted"><span>{ptgiAssessments.length} aplicaciones registradas · promedio validado {ptgiAverage === null ? "—" : fmtPct(ptgiPct) + " · original " + ptgiAverage.toFixed(1) + " / 105"}</span><IndicatorStatusBadge status={ptgiStatus} /></div>
              <div className="mt-3 space-y-3">
                {ptgiAssessments.length ? ptgiAssessments.map((row) => (
                  <article key={row.id_evaluacion_cpt} className="rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">{formatSqlDateOnly(row.fecha)}</p>
                      <span className="rounded-full bg-canvas px-2.5 py-1 text-[11px] text-muted">{row.estado_evaluacion}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted">{row.version_instrumento} · {row.respuestas}/21 respuestas</p>
                    <p className="mt-2 text-sm font-semibold tabular-nums">
                      {row.estado_evaluacion === "Validada" ? fmtPct(scaleToPercentage(Number(row.puntaje_total_cpt), 0, 105)) + " · equivalente" : row.estado_evaluacion === "Incompleta" ? "Autorizada · pendiente de respuesta" : "Pendiente de revisión"}
                    </p>
                    {row.estado_evaluacion === "Validada" && (
                      <>
                        <p className="mt-1 text-xs text-muted">Puntaje original: {Number(row.puntaje_total_cpt).toFixed(0)} / 105</p>
                        <div className="mt-2"><IndicatorStatusBadge status={indicatorStatus(scaleToPercentage(Number(row.puntaje_total_cpt), 0, 105), "resilience")} /></div>
                      </>
                    )}
                    {canManage && row.estado_evaluacion === "Completa" && row.consentimiento_registrado && Number(row.respuestas) === 21 && (
                      <button type="button" disabled={actionBusy} onClick={() => validateAssessment("PTGI-21", row.id_evaluacion_cpt)}
                        className="mt-3 rounded-lg bg-brand-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                        Revisar y validar
                      </button>
                    )}
                  </article>
                )) : <p className="text-xs text-muted">Sin aplicaciones PTGI-21 registradas.</p>}
              </div>
              <p className="mt-3 text-[11px] leading-5 text-muted">
                PTGI-21 solo se autoriza de forma individual. No se solicitan relatos del evento ni detalles personales en esta plataforma.
              </p>
            </div>
          </div>
        </section>
      )}

      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <h2 className="font-semibold">Metas personales</h2>
          <div className="mt-4 space-y-3">
            {data.goals.length ? data.goals.map((goal) => <article key={goal.id_meta} className="rounded-xl border border-line p-3">
              <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold text-brand-700">{goal.categoria}</p><p className="mt-1 text-sm">{goal.descripcion}</p><p className="mt-1 text-xs text-muted">Estado observado: {goal.fecha_estado ? formatSqlDateOnly(goal.fecha_estado) : "—"}</p></div>
                <span className={"shrink-0 rounded-full px-2.5 py-1 text-xs " + (goal.ultimo_estado === "Cumplida" ? "bg-teal-50 text-teal-700" : "bg-amber-50 text-amber-700")}>{goal.ultimo_estado}</span></div>
            </article>) : <p className="text-sm text-muted">Sin metas activas.</p>}
          </div>
        </section>
        <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
          <h2 className="font-semibold">Red de apoyo · historial</h2>
          <div className="mt-4 space-y-3">
            {data.networks.length ? data.networks.map((network) => <article key={network.fecha} className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
              <div><p className="text-sm font-medium">{formatSqlDateOnly(network.fecha)}</p><p className="mt-1 text-xs text-muted">{network.contactos_activos} contactos · {network.interacciones_sociales} interacciones</p></div>
              <span className={"rounded-full px-2.5 py-1 text-xs " + (isAzure ? "bg-canvas text-muted" : network.red_apoyo_activa ? "bg-teal-50 text-teal-700" : "bg-amber-50 text-amber-700")}>{isAzure ? "Nivel: " + (network.nivel_apoyo ?? "Sin dato") : network.red_apoyo_activa ? "Activa" : "No activa"}</span>
            </article>) : <p className="text-sm text-muted">Sin valoraciones registradas.</p>}
          </div>
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
        <h2 className="font-semibold">Hábitos registrados</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs text-muted"><th className="pb-3 pr-4 font-medium">Fecha</th><th className="pb-3 pr-4 font-medium">Hábito</th><th className="pb-3 pr-4 font-medium">Intensidad</th><th className="pb-3 font-medium">Estado</th></tr></thead>
            <tbody>{data.habits.map((habit, index) => <tr key={habit.fecha + habit.nombre_habito + index} className="border-b border-line last:border-0"><td className="py-3 pr-4">{formatSqlDateOnly(habit.fecha)}</td><td className="py-3 pr-4">{habit.nombre_habito}</td><td className="py-3 pr-4">{habit.intensidad}</td><td className="py-3">{habit.completado ? "Completado" : "Pendiente"}</td></tr>)}</tbody>
          </table>
          {!data.habits.length && <p className="text-sm text-muted">Sin hábitos registrados.</p>}
        </div>
      </section>

      <section className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
        <h2 className="font-semibold">Sesiones</h2>
        <div className="mt-4 space-y-2">
          {data.sessions.length ? data.sessions.map((session, index) => <div key={session.inicio + index} className="flex flex-wrap justify-between gap-2 border-b border-line py-3 last:border-0">
            <span className="text-sm">{formatSqlDateTimePeru(session.inicio)}</span>
            <span className="text-xs text-muted">{session.modalidad} · {session.estado}</span>
          </div>) : <p className="text-sm text-muted">Sin sesiones registradas.</p>}
        </div>
      </section>

      <p className="mt-6 text-xs leading-5 text-muted">Este perfil presenta registros estructurados y descriptivos; no incluye notas narrativas, diagnósticos ni recomendaciones clínicas automatizadas.</p>
    </div>
  );
}
