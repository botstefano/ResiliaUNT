"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";

type RequestRow = {
  id_solicitud: number;
  fecha_solicitud: string;
  motivo_breve: string | null;
  estado: "Pendiente" | "Atendida" | "Rechazada";
  id_estudiante: number;
  codigo_universitario: string;
  nombre: string;
  ciclo_academico: number | null;
  turno: string | null;
};

function dateLabel(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value.slice(0, 10)
    : parsed.toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "short" });
}

export default function TherapistSessionRequests() {
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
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

  async function updateRequest(id: number, state: "Atendida" | "Rechazada") {
    setBusyId(id);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/sessions/requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_solicitud: id, estado: state }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo actualizar la solicitud.");
      setMessage(result.message || "Solicitud actualizada.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar la solicitud.");
    } finally {
      setBusyId(null);
    }
  }

  const pendingCount = requests.filter((request) => request.estado === "Pendiente").length;

  return (
    <section className="mb-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Solicitudes de sesiones adicionales</p>
          <p className="mt-1 text-xs leading-5 text-muted">
            Solicitudes recibidas de estudiantes de tu cartera asignada. Al marcarlas atendidas, puedes programar la cita desde la agenda profesional.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">{pendingCount} pendientes</span>
          <button type="button" onClick={() => load().catch((err) => setError(err instanceof Error ? err.message : "Error de conexión."))}
            disabled={loading} aria-label="Actualizar solicitudes"
            className="rounded-lg border border-line p-2 text-muted hover:bg-canvas disabled:opacity-50">
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mt-4 rounded-lg bg-teal-50 p-3 text-xs text-teal-800">{message}</p>}

      {loading ? <p className="mt-4 text-xs text-muted">Cargando solicitudes...</p>
        : requests.length ? (
          <div className="mt-4 space-y-3">
            {requests.map((request) => (
              <article key={request.id_solicitud} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">{request.nombre}</p>
                    <p className="mt-1 text-xs text-muted">
                      {request.codigo_universitario} · Ciclo {request.ciclo_academico ?? "—"} · {request.turno ?? "—"}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">Recibida: {dateLabel(request.fecha_solicitud)}</p>
                  </div>
                  <span className={"rounded-full px-2.5 py-1 text-[11px] font-semibold " +
                    (request.estado === "Pendiente" ? "bg-amber-50 text-amber-800" :
                      request.estado === "Atendida" ? "bg-teal-50 text-teal-800" : "bg-canvas text-muted")}>
                    {request.estado}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <Link href={"/portal/terapeuta/estudiantes/" + request.id_estudiante}
                    className="text-xs font-semibold text-brand-700 underline underline-offset-2">Abrir Perfil 360</Link>
                  {request.estado === "Pendiente" && (
                    <div className="flex gap-2">
                      <button type="button" disabled={busyId === request.id_solicitud}
                        onClick={() => updateRequest(request.id_solicitud, "Rechazada")}
                        className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-muted disabled:opacity-50">
                        Rechazar
                      </button>
                      <button type="button" disabled={busyId === request.id_solicitud}
                        onClick={() => updateRequest(request.id_solicitud, "Atendida")}
                        className="rounded-lg bg-brand-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                        {busyId === request.id_solicitud ? "Guardando..." : "Marcar atendida"}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : <p className="mt-4 rounded-xl bg-canvas p-4 text-xs text-muted">No hay solicitudes recibidas de tu cartera.</p>}
    </section>
  );
}
