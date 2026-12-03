"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, LoaderCircle, Mail, Send } from "lucide-react";

type NotificationStatus = "sent" | "not_configured" | "invalid_test_recipient" | "failed";
type NotificationItem = {
  key: string;
  label: string;
  status: NotificationStatus;
};
type Result = {
  ok: boolean;
  student: string;
  sent: number;
  total: number;
  notifications: NotificationItem[];
  message: string;
};

export default function DemoEmailNotificationsPanel() {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  async function sendDemoEmails() {
    setSending(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/demo/email-notifications", {
        method: "POST",
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "No se pudieron enviar los correos de demostración.");
      }
      setResult(payload as Result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de conexión al enviar los correos.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="mb-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-brand-50 p-3 text-brand-700"><Mail size={21} /></span>
          <div>
            <p className="text-sm font-medium text-brand-700">Demostración del sistema</p>
            <h2 className="mt-1 text-lg font-semibold text-ink">Notificaciones por correo al estudiante</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">
              Envía cuatro correos de ejemplo al buzón de pruebas: sesión, registro diario, resumen semanal y metas.
              Se ejecutan únicamente al pulsar el botón; no hay envíos por horario.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void sendDemoEmails()}
          disabled={sending}
          className="inline-flex items-center gap-2 rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {sending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
          {sending ? "Enviando correos..." : "Enviar 4 correos de prueba"}
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" /> {error}
        </p>
      )}

      {result && (
        <div className="mt-4 rounded-xl border border-line bg-canvas p-4" role="status" aria-live="polite">
          <div className="flex items-start gap-2">
            {result.ok
              ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-teal-700" />
              : <AlertCircle size={18} className="mt-0.5 shrink-0 text-amber-700" />}
            <div>
              <p className="text-sm font-semibold text-ink">{result.sent} de {result.total} correos aceptados por EmailJS</p>
              <p className="mt-1 text-xs leading-5 text-muted">{result.message}</p>
              <p className="mt-1 text-xs text-muted">Perfil sintético: {result.student}</p>
            </div>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {result.notifications.map((item) => (
              <li key={item.key} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-white px-3 py-2">
                <span className="text-xs font-medium text-ink">{item.label}</span>
                <span className={"shrink-0 text-[11px] font-semibold " + (item.status === "sent" ? "text-teal-700" : "text-red-700")}>
                  {item.status === "sent" ? "Aceptado" :
                    item.status === "not_configured" ? "Sin configurar" :
                      item.status === "invalid_test_recipient" ? "Destinatario inválido" : "Error"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
