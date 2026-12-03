"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, LoaderCircle, Mail, Send, Users } from "lucide-react";

type StudentOption = {
  id_estudiante: number;
  codigo_universitario: string;
  nombre_visible: string;
  ciclo_academico: number | null;
  turno: string | null;
};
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

const syntheticStudentCode = /^SYN-2026-\d{3,}$/;

export default function DemoEmailNotificationsPanel() {
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    let active = true;
    async function loadStudents() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/therapist/students", { cache: "no-store" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "No se pudo cargar la cartera de estudiantes.");
        const assigned = (payload.students ?? []).filter((student: StudentOption) =>
          syntheticStudentCode.test(student.codigo_universitario),
        ) as StudentOption[];
        if (!active) return;
        setStudents(assigned);
        if (!assigned.length) {
          setError("No hay estudiantes sintéticos asignados a tu perfil para esta demostración.");
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "No se pudo cargar la cartera.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadStudents();
    return () => { active = false; };
  }, []);

  async function sendDemoEmails() {
    if (!selectedStudentId) {
      setError("Selecciona primero al estudiante cuyos datos se utilizarán.");
      return;
    }
    setSending(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/demo/email-notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ studentId: Number(selectedStudentId) }),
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

  const selectedStudent = students.find((student) => String(student.id_estudiante) === selectedStudentId);

  return (
    <section className="mb-6 rounded-2xl border border-line bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-brand-50 p-3 text-brand-700"><Mail size={21} /></span>
          <div>
            <p className="text-sm font-medium text-brand-700">Demostración del sistema</p>
            <h2 className="mt-1 text-lg font-semibold text-ink">Notificaciones por correo al estudiante</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-muted">
              Selecciona un estudiante de tu cartera. ResiliaUNT utilizará sus datos sintéticos actuales para preparar
              cuatro correos de ejemplo y enviarlos únicamente al buzón de pruebas configurado.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-canvas px-3 py-1.5 text-xs font-medium text-muted">
          <Users size={14} /> {loading ? "Cargando cartera..." : students.length + " perfiles disponibles"}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div>
          <label htmlFor="demoEmailStudent" className="mb-2 block text-sm font-medium text-ink">Estudiante para la simulación</label>
          <select
            id="demoEmailStudent"
            value={selectedStudentId}
            onChange={(event) => { setSelectedStudentId(event.target.value); setResult(null); setError(""); }}
            disabled={loading || sending || !students.length}
            className="w-full rounded-xl border border-line bg-white px-3 py-3 text-sm disabled:cursor-not-allowed disabled:bg-canvas"
          >
            <option value="">Selecciona un estudiante</option>
            {students.map((student) => (
              <option key={student.id_estudiante} value={student.id_estudiante}>
                {student.nombre_visible} · {student.codigo_universitario}
              </option>
            ))}
          </select>
          {selectedStudent && (
            <p className="mt-2 text-xs text-muted">
              Perfil seleccionado: {selectedStudent.codigo_universitario} · Ciclo {selectedStudent.ciclo_academico ?? "—"} · {selectedStudent.turno ?? "—"}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void sendDemoEmails()}
          disabled={loading || sending || !selectedStudentId}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3 text-sm font-semibold text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {sending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
          {sending ? "Enviando correos..." : "Enviar 4 correos de prueba"}
        </button>
      </div>

      <p className="mt-3 text-xs leading-5 text-muted">
        Incluye recordatorio de sesión, registro diario, resumen semanal y metas. Todos los envíos son manuales; no hay
        programación automática. Se excluyen resultados clínicos, respuestas de evaluaciones y notas privadas.
      </p>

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
              <p className="mt-1 text-xs text-muted">Perfil utilizado: {result.student}</p>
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
