"use client";

import { useEffect, useState } from "react";
import { formatSqlDateTimePeru } from "@/lib/dates";

type Session = {
  id_sesion: number;
  id_estudiante: number;
  inicio: string;
  fin: string | null;
  estado: string;
  modalidad: string;
  sala_terapia: { nombre_sala: string; pabellon: string | null } | null;
};

function SessionRow({ session }: { session: Session }) {
  return (
    <article key={session.id_sesion} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
      <div>
        <p className="text-sm font-semibold">{formatSqlDateTimePeru(session.inicio)}</p>
        <p className="mt-1 text-xs text-muted">
          Modalidad {session.modalidad}{session.sala_terapia ? " · " + session.sala_terapia.nombre_sala : ""}
        </p>
      </div>
      <span className={"rounded-full px-3 py-1 text-xs font-medium " + (
        session.estado === "Programada"
          ? "bg-sky-50 text-sky-700"
          : session.estado === "Realizada"
            ? "bg-brand-50 text-brand-700"
            : "bg-amber-50 text-amber-800"
      )}>
        {session.estado}
      </span>
    </article>
  );
}

export default function SessionsList() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/sessions", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudieron cargar las sesiones.");
        setSessions(data.sessions);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Error de conexión."))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="text-sm text-muted">Cargando sesiones...</p>;
  if (error) return <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{error}</p>;

  const now = Date.now();
  const upcoming = sessions
    .filter((session) => session.estado === "Programada" && Date.parse(session.inicio) > now)
    .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
  const upcomingIds = new Set(upcoming.map((session) => session.id_sesion));
  const history = sessions
    .filter((session) => !upcomingIds.has(session.id_sesion))
    .sort((a, b) => Date.parse(b.inicio) - Date.parse(a.inicio));

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-white p-6 shadow-soft">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Próximas sesiones</h2>
            <p className="mt-1 text-xs text-muted">Citas futuras confirmadas por tu terapeuta.</p>
          </div>
          <span className="text-xs text-muted">{upcoming.length} programadas</span>
        </div>
        {upcoming.length ? (
          <div className="divide-y divide-line">
            {upcoming.map((session) => <SessionRow key={session.id_sesion} session={session} />)}
          </div>
        ) : (
          <p className="rounded-xl bg-canvas p-4 text-sm text-muted">
            No tienes sesiones programadas por el momento. Tu historial de atención permanece disponible abajo.
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-line bg-white p-6 shadow-soft">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Historial de sesiones</h2>
            <p className="mt-1 text-xs text-muted">Atenciones anteriores y otros cambios de estado.</p>
          </div>
          <span className="text-xs text-muted">{history.length} sesiones</span>
        </div>
        {history.length ? (
          <div className="divide-y divide-line">
            {history.map((session) => <SessionRow key={session.id_sesion} session={session} />)}
          </div>
        ) : (
          <p className="rounded-xl bg-canvas p-4 text-sm text-muted">Todavía no hay sesiones anteriores.</p>
        )}
      </section>
    </div>
  );
}
