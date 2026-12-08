"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import IndicatorStatusBadge from "@/components/indicator-status-badge";
import { indicatorStatus, scaleToPercentage } from "@/lib/analytics/kpi";
import {
  ASSESSMENT_DEFINITIONS,
  formatAssessmentStatus,
  type AssessmentCode,
} from "@/lib/assessments/instruments";

type HistoryRow = {
  id: number;
  fecha: string;
  status: string;
  version: string;
  score: number | null;
};
type AssessmentData = {
  instruments: {
    brs: { version_instrumento: string; estado_validacion: string } | null;
    ptgi: { version_instrumento: string; estado_validacion: string } | null;
  };
  brsHistory: HistoryRow[];
  ptgiHistory: Array<HistoryRow & { authorized: boolean; hasResponses: boolean }>;
  ptgiPending: { authorizationId: number; fecha: string; version: string } | null;
  availability: { brs: boolean; ptgi: boolean };
  notice: string;
};

const BRS_OPTIONS = [
  { value: 1, label: "Totalmente en desacuerdo" },
  { value: 2, label: "En desacuerdo" },
  { value: 3, label: "Ni de acuerdo ni en desacuerdo" },
  { value: 4, label: "De acuerdo" },
  { value: 5, label: "Totalmente de acuerdo" },
];
const PTGI_OPTIONS = [
  { value: 0, label: "No lo experimenté" },
  { value: 1, label: "En muy pequeña medida" },
  { value: 2, label: "En pequeña medida" },
  { value: 3, label: "En medida moderada" },
  { value: 4, label: "En gran medida" },
  { value: 5, label: "En muy gran medida" },
];

function displayDate(value: string) {
  const date = value.slice(0, 10);
  const parts = date.split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : date;
}

export default function AssessmentCenter() {
  const [data, setData] = useState<AssessmentData | null>(null);
  const [code, setCode] = useState<AssessmentCode>("BRS-6");
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/assessments", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudieron cargar las evaluaciones.");
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de conexión.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const definition = ASSESSMENT_DEFINITIONS[code];
  const options = code === "BRS-6" ? BRS_OPTIONS : PTGI_OPTIONS;
  const completedCount = useMemo(
    () => Object.keys(answers).filter((key) => answers[Number(key)] !== undefined).length,
    [answers],
  );
  const canAnswer = code === "BRS-6"
    ? Boolean(data?.availability.brs)
    : Boolean(data?.availability.ptgi && data?.ptgiPending);

  function selectCode(nextCode: AssessmentCode) {
    setCode(nextCode);
    setAnswers({});
    setConsent(false);
    setMessage("");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setError("");
    if (completedCount !== definition.itemCount) {
      setError("Responde todos los reactivos antes de guardar.");
      return;
    }
    if (!consent) {
      setError("Confirma el aviso antes de guardar.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        code,
        answers: Array.from({ length: definition.itemCount }, (_, index) => answers[index + 1]),
        consent: true,
        ...(code === "PTGI-21" ? { authorizationId: data?.ptgiPending?.authorizationId } : {}),
      };
      const response = await fetch("/api/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo guardar la evaluación.");
      setAnswers({});
      setConsent(false);
      setMessage(result.message || "Evaluación guardada.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la evaluación.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-muted">Cargando evaluaciones...</p>;

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
        <p className="text-sm font-semibold text-amber-950">Entorno sintético · prueba técnica</p>
        <p className="mt-1 text-xs leading-5 text-amber-900">
          Los enunciados de esta pantalla fueron redactados únicamente para la demostración. No son los reactivos oficiales ni una versión validada de BRS-6 o PTGI-21. Permiten probar el llenado, guardado e historial con perfiles sintéticos; sus respuestas y puntuaciones no deben interpretarse como resultados psicológicos ni utilizarse con estudiantes reales.
        </p>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => selectCode("BRS-6")}
          className={"rounded-2xl border p-4 text-left transition " + (code === "BRS-6" ? "border-brand-500 bg-brand-50" : "border-line bg-white hover:bg-canvas")}>
          <p className="text-xs font-semibold text-brand-700">KPI 1</p>
          <p className="mt-1 text-base font-semibold text-ink">Resiliencia · BRS-6</p>
          <p className="mt-1 text-xs text-muted">6 reactivos · escala 1–5</p>
        </button>
        <button type="button" onClick={() => selectCode("PTGI-21")}
          className={"rounded-2xl border p-4 text-left transition " + (code === "PTGI-21" ? "border-brand-500 bg-brand-50" : "border-line bg-white hover:bg-canvas")}>
          <p className="text-xs font-semibold text-brand-700">MO-PTG-01</p>
          <p className="mt-1 text-base font-semibold text-ink">Crecimiento postraumático · PTGI-21</p>
          <p className="mt-1 text-xs text-muted">21 reactivos · escala 0–5 · requiere autorización</p>
        </button>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 shadow-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-brand-700">Evaluación personal</p>
            <h2 className="mt-1 text-xl font-semibold">{definition.name}</h2>
            <p className="mt-1 text-xs text-muted">{definition.itemCount} reactivos · {definition.scaleDescription}</p>
          </div>
          <span className="rounded-full bg-canvas px-3 py-1 text-xs font-medium text-muted">
            {completedCount}/{definition.itemCount} respondidos
          </span>
        </div>

        {code === "PTGI-21" && !data?.ptgiPending && (
          <div className="mt-5 rounded-xl border border-line bg-canvas p-4 text-sm text-muted">
            No tienes una aplicación PTGI-21 pendiente. Este instrumento solo aparece cuando tu terapeuta registra una autorización; la participación es voluntaria.
          </div>
        )}

        {code === "BRS-6" && !data?.availability.brs && (
          <div className="mt-5 rounded-xl border border-line bg-canvas p-4 text-sm text-muted">
            La versión sintética BRS-6 no está configurada en la base de datos.
          </div>
        )}

        {canAnswer && (
          <form onSubmit={submit} className="mt-5 space-y-4">
            {Array.from({ length: definition.itemCount }, (_, index) => {
              const itemNumber = index + 1;
              return (
                <fieldset key={itemNumber} className="rounded-xl border border-line p-4">
                  <legend className="px-1 text-sm font-semibold text-ink">Reactivo {itemNumber}</legend>
                  <p className="mb-3 text-xs leading-5 text-muted">
                    {definition.items[index]}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {options.map((option) => (
                      <label key={option.value} className={"flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-xs transition " + (answers[itemNumber] === option.value ? "border-brand-500 bg-brand-50" : "border-line hover:bg-canvas")}>
                        <input type="radio" name={"item-" + itemNumber} value={option.value}
                          checked={answers[itemNumber] === option.value}
                          onChange={() => setAnswers((current) => ({ ...current, [itemNumber]: option.value }))}
                          className="mt-0.5 accent-brand-700" />
                        <span><strong className="mr-1">{option.value}</strong>{option.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}

            <label className="flex items-start gap-3 rounded-xl bg-canvas p-4 text-xs leading-5 text-muted">
              <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-0.5 h-4 w-4 accent-brand-700" />
              <span>Confirmo que deseo participar en esta prueba técnica con un perfil sintético y entiendo que los enunciados y resultados son únicamente demostrativos, no oficiales ni clínicos.</span>
            </label>

            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-teal-50 p-3 text-sm text-teal-800">{message}</p>}

            <button type="submit" disabled={saving || completedCount !== definition.itemCount || !consent}
              className="w-full rounded-xl bg-brand-700 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
              {saving ? "Guardando..." : "Guardar respuestas"}
            </button>
          </form>
        )}
        {!canAnswer && message && <p role="status" className="mt-4 rounded-lg bg-teal-50 p-3 text-sm text-teal-800">{message}</p>}
        {!canAnswer && error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-white p-5">
          <h2 className="font-semibold">Historial BRS-6</h2>
          <p className="mt-1 text-xs text-muted">El resultado solo se muestra después de la revisión profesional.</p>
          <div className="mt-4 space-y-3">
            {data?.brsHistory.length ? data.brsHistory.map((row) => (
              <article key={row.id} className="flex items-center justify-between gap-3 border-b border-line pb-3 last:border-0">
                <div>
                  <p className="text-sm font-medium">{displayDate(row.fecha)}</p>
                  <p className="mt-1 text-xs text-muted">{formatAssessmentStatus(row.status)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold tabular-nums">{row.score === null ? "En revisión" : Number(row.score).toFixed(2) + " / 5"}</p>
                  {row.score !== null && (
                    <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
                      <span className="text-xs text-muted">{scaleToPercentage(Number(row.score), 1, 5)?.toFixed(1)}%</span>
                      <IndicatorStatusBadge status={indicatorStatus(scaleToPercentage(Number(row.score), 1, 5), "resilience")} />
                    </div>
                  )}
                </div>
              </article>
            )) : <p className="text-sm text-muted">Aún no hay aplicaciones BRS.</p>}
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-white p-5">
          <h2 className="font-semibold">Historial PTGI-21</h2>
          <p className="mt-1 text-xs text-muted">Medida complementaria; no constituye un KPI adicional ni un diagnóstico.</p>
          <div className="mt-4 space-y-3">
            {data?.ptgiHistory.length ? data.ptgiHistory.map((row) => (
              <article key={row.id} className="flex items-center justify-between gap-3 border-b border-line pb-3 last:border-0">
                <div>
                  <p className="text-sm font-medium">{displayDate(row.fecha)}</p>
                  <p className="mt-1 text-xs text-muted">{formatAssessmentStatus(row.status)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold tabular-nums">{row.score === null ? "En revisión" : Number(row.score) + " / 105"}</p>
                  {row.score !== null && (
                    <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
                      <span className="text-xs text-muted">{scaleToPercentage(Number(row.score), 0, 105)?.toFixed(1)}%</span>
                      <IndicatorStatusBadge status={indicatorStatus(scaleToPercentage(Number(row.score), 0, 105), "resilience")} />
                    </div>
                  )}
                </div>
              </article>
            )) : <p className="text-sm text-muted">Aún no hay aplicaciones PTGI autorizadas.</p>}
          </div>
        </div>
      </section>
      <p className="text-xs leading-5 text-muted">
        Las respuestas completas quedan pendientes de revisión. Solo las aplicaciones con consentimiento, todas sus respuestas y estado revisado se incorporan a la siguiente carga del DataMart.
      </p>
    </div>
  );
}
