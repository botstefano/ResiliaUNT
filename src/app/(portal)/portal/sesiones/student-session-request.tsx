"use client";

import { useCallback, useEffect, useState } from "react";

type RequestRow = {
  id_solicitud: number;
  fecha_solicitud: string;
  motivo_breve: string | null;
  estado: "Pendiente" | "Atendida" | "Rechazada";
  terapeuta: string | null;
};

function dateLabel(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value.slice(0, 10)
    : parsed.toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "short" });
}

export default function StudentSessionRequest() {
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/sessions/requests", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No se pudieron consultar las solicitudes.");
    setRequests(result.requests ?? []);
  }, []);

  useEffect(() => {
    load().catch((err) => setError(err instanceof Error ? err.message : "Error de conexión."))
      .finally(() => setLoading(false));
  }, [load]);

  const pending = requests.some((request) => request.estado === "Pendiente");

  async function submit() {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/sessions/requests", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo enviar la solicitud.");
      setMessage(result.message || "Solicitud registrada.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar la solicitud.");
      await load().catch(() => undefined);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mb-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Solicitar una sesión adicional</p>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
            Envía una solicitud a tu terapeuta asignado. La fecha y hora se coordinan después de que el profesional la revise.
          </p>
        </div>
        <button type="button" onClick={submit} disabled={saving || loading || pending}
          className="rounded-xl bg-brand-700 px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? "Enviando..." : pending ? "Solicitud pendiente" : "Solicitar sesión"}
        </button>
      </div>

      <div className="mt-4 rounded-xl bg-canvas p-3 text-xs leading-5 text-muted">
        No necesitas escribir detalles personales. El sistema enviará una solicitud breve al terapeuta responsable de tu atención.
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mt-3 rounded-lg bg-teal-50 p-3 text-sm text-teal-800">{message}</p>}

      <div className="mt-4">
        <h3 className="text-xs font-semibold text-muted">Estado de mis solicitudes</h3>
        {loading ? <p className="mt-2 text-xs text-muted">Cargando solicitudes...</p>
          : requests.length ? (
            <div className="mt-2 space-y-2">
              {requests.map((request) => (
                <article key={request.id_solicitud} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
                  <div>
                    <p className="text-xs font-medium text-ink">Solicitud del {dateLabel(request.fecha_solicitud)}</p>
                    <p className="mt-1 text-[11px] text-muted">Profesional asignado: {request.terapeuta ?? "Pendiente de asignación"}</p>
                  </div>
                  <span className={"rounded-full px-2.5 py-1 text-[11px] font-semibold " +
                    (request.estado === "Pendiente" ? "bg-amber-50 text-amber-800" :
                      request.estado === "Atendida" ? "bg-teal-50 text-teal-800" : "bg-canvas text-muted")}>
                    {request.estado}
                  </span>
                </article>
              ))}
            </div>
          ) : <p className="mt-2 text-xs text-muted">Aún no has enviado solicitudes adicionales.</p>}
      </div>
    </section>
  );
}
