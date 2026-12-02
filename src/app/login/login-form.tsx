"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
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
  const [useLegacySupabase, setUseLegacySupabase] = useState(false);
  const usingAzure = azureSqlAuthEnabled && !useLegacySupabase;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const safeDestination = redirectTo === "/movil/estudiante" ? "/movil/estudiante" : "/portal";

      if (usingAzure) {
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

  function toggleAuthMode() {
    setUseLegacySupabase((current) => !current);
    setError("");
  }

  return (
    <div>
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
      </form>

      {azureSqlAuthEnabled && (
        <div className="mt-4 space-y-3">
          <button type="button" onClick={toggleAuthMode}
            className="w-full rounded-xl border border-brand-600 px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
            {useLegacySupabase ? "Volver al acceso nuevo de Azure SQL" : "Ingresar con mi cuenta anterior de Supabase"}
          </button>
        </div>
      )}

      {!usingAzure ? (
        <div className="mt-4 text-right">
          <Link href="/forgot-password" className="text-sm font-medium text-brand-700 hover:underline">
            ¿Olvidaste tu contraseña?
          </Link>
        </div>
      ) : (
        <p className="mt-4 text-right text-xs text-muted">
          El restablecimiento automático de contraseñas Azure todavía no está habilitado.
        </p>
      )}
    </div>
  );
}
