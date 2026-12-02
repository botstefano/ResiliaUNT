"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

type Signal = {
  code: "BRS_DESCENSO" | "INTRUSIVOS_7D" | "REGISTRO_HABITOS";
  title: string;
  detail: string;
  referenceDate?: string;
};

type PriorityAlert = {
  id_estudiante: number;
  codigo_universitario: string;
  nombre: string;
  ciclo_academico: number | null;
  turno: string | null;
  señales: Signal[];
  señales_activas: number;
  prioridad: "Revisión prioritaria";
};

type Payload = {
  alerts: PriorityAlert[];
  studentsReviewed: number;
  studentsWithPriority: number;
  generatedAt: string;
  method: string;
  caveat: string;
};

function displayDate(value: string) {
  const parts = value.slice(0, 10).split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : value;
}

export default function EarlyWarningPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/therapist/alerts", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudieron calcular las alertas.");
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el motor de alertas.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="mb-6 rounded-2xl border border-amber-200 bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-amber-50 p-3 text-amber-700"><AlertTriangle size={21} /></span>
          <div>
            <p className="text-sm font-medium text-amber-800">Seguimiento profesional</p>
            <h2 className="mt-1 text-lg font-semibold text-ink">Motor de alerta temprana</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">
              Señales operativas para ayudar a priorizar la revisión del Perfil 360. No representan diagnósticos ni decisiones clínicas automáticas.
            </p>
          </div>
        </div>
        <button type="button" onClick={() => void load(true)} disabled={loading || refreshing}
          className="inline-flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-canvas disabled:opacity-50">
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          Actualizar
        </button>
      </div>

      {loading ? (
        <p className="mt-5 text-sm text-muted">Calculando señales de seguimiento...</p>
      ) : error ? (
        <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>
      ) : (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-canvas p-4">
              <p className="text-xs text-muted">Estudiantes revisados</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{data?.studentsReviewed ?? 0}</p>
            </div>
            <div className="rounded-xl bg-canvas p-4">
              <p className="text-xs text-muted">Revisión prioritaria</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{data?.studentsWithPriority ?? 0}</p>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {data?.alerts.length ? data.alerts.map((alert) => (
              <article key={alert.id_estudiante} className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">{alert.nombre}</p>
                    <p className="mt-1 text-xs text-muted">
                      {alert.codigo_universitario} · Ciclo {alert.ciclo_academico ?? "—"} · {alert.turno ?? "—"}
                    </p>
                    <span className="mt-2 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
                      {alert.prioridad} · {alert.señales_activas}/3 señales
                    </span>
                  </div>
                  <Link href={"/portal/terapeuta/estudiantes/" + alert.id_estudiante}
                    className="text-xs font-semibold text-brand-700 underline underline-offset-2">
                    Abrir Perfil 360
                  </Link>
                </div>
                <ul className="mt-3 space-y-2">
                  {alert.señales.map((signal) => (
                    <li key={signal.code} className="rounded-lg border border-line bg-white p-3">
                      <p className="text-xs font-semibold text-ink">{signal.title}</p>
                      <p className="mt-1 text-xs leading-5 text-muted">{signal.detail}</p>
                      {signal.referenceDate && <p className="mt-1 text-[11px] text-muted">Fecha de referencia: {displayDate(signal.referenceDate)}</p>}
                    </li>
                  ))}
                </ul>
              </article>
            )) : (
              <p className="rounded-xl border border-line bg-canvas p-4 text-sm text-muted">
                No hay estudiantes que cumplan al menos dos de las tres reglas de revisión prioritaria en la información disponible.
              </p>
            )}
          </div>

          <p className="mt-4 text-xs leading-5 text-muted">{data?.method}</p>
          <p className="mt-1 text-xs leading-5 text-muted">{data?.caveat}</p>
          {data?.generatedAt && <p className="mt-2 text-[11px] text-muted">Cálculo actualizado: {new Date(data.generatedAt).toLocaleString("es-PE")}</p>}
        </>
      )}
    </section>
  );
}
