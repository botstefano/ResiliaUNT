"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type LoginFormProps = {
  redirectTo?: string;
  azureSqlAuthEnabled?: boolean;
};

export default function LoginForm({
  redirectTo = "/portal",
  azureSqlAuthEnabled = false,
}: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const safeDestination = redirectTo === "/movil/estudiante" ? "/movil/estudiante" : "/portal";

      if (azureSqlAuthEnabled) {
        const response = await fetch("/api/auth/azure-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, redirectTo: safeDestination }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "No se pudo iniciar sesión.");
        router.replace(result.destination === "/movil/estudiante" ? "/movil/estudiante" : "/portal");
      } else {
        const supabase = createSupabaseBrowserClient();
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        router.replace(safeDestination);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar sesión.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-8 space-y-5">
      <div>
        <label htmlFor="email" className="mb-2 block text-sm font-medium">Correo electrónico</label>
        <input id="email" type="email" autoComplete="username" required value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="w-full rounded-xl border border-line px-4 py-3 outline-none focus:border-brand-500" />
      </div>
      <div>
        <label htmlFor="password" className="mb-2 block text-sm font-medium">Contraseña</label>
        <input id="password" type="password" autoComplete="current-password" required value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="w-full rounded-xl border border-line px-4 py-3 outline-none focus:border-brand-500" />
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={loading}
        className="w-full rounded-xl bg-brand-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60">
        {loading ? "Ingresando..." : "Iniciar sesión"}
      </button>
      {azureSqlAuthEnabled && (
        <p className="text-xs leading-5 text-muted">
          El acceso se valida mediante Azure SQL. Las cuentas sintéticas deben tener una contraseña individual provisionada.
        </p>
      )}
    </form>
  );
}
