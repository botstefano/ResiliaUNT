import "server-only";

import { cookies } from "next/headers";
import type { ConnectionPool } from "mssql";
import sql from "mssql";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { getAuthContext, type AppProfile, type AppUser } from "@/lib/auth/context";
import { verifyDemoSession } from "@/lib/auth/demo-session";

export const AZURE_SESSION_COOKIE = "resilia_azure_session";

export type AzureApplicationContext = {
  backend: "azure";
  pool: ConnectionPool;
  user: AppUser;
  profile: AppProfile;
  isMobileStudent: boolean;
  supabase: null;
};

export type SupabaseApplicationContext = {
  backend: "supabase";
  pool: null;
  user: AppUser | null;
  profile: AppProfile | null;
  isMobileStudent: boolean;
  supabase: Awaited<ReturnType<typeof getAuthContext>>["supabase"];
};

export type ApplicationContext = AzureApplicationContext | SupabaseApplicationContext;

/**
 * Resolves the Azure signed session against the live OLTP record on every
 * request. Cookie claims are never trusted as a substitute for the database:
 * identifier, account code and active status must still match.
 */
async function getAzureSessionContext(): Promise<AzureApplicationContext | null> {
  if (process.env.AZURE_SQL_APP_ENABLED !== "true") return null;

  const cookieStore = cookies();
  const token = cookieStore.get(AZURE_SESSION_COOKIE)?.value;
  const isMobileStudent = cookieStore.get("resilia_mobile_student")?.value === "1";
  if (!token) return null;

  const claims = verifyDemoSession(token);
  if (!claims) return null;

  const pool = await getAzureSqlPool();
  if (claims.role === "estudiante" && claims.id_estudiante) {
    const code = claims.sub.startsWith("azure:student:")
      ? claims.sub.slice("azure:student:".length)
      : "";
    if (!code) return null;

    const result = await pool.request()
      .input("id", sql.Int, claims.id_estudiante)
      .input("code", sql.VarChar(20), code)
      .query<{
        id_estudiante: number;
        codigo_universitario: string;
        nombre: string;
        email: string | null;
      }>([
        "SELECT id_estudiante, codigo_universitario, nombre, email",
        "FROM oltp_resiliencia.estudiante",
        "WHERE id_estudiante = @id AND codigo_universitario = @code AND activo = 1;",
      ].join(" "));

    const student = result.recordset[0];
    if (!student) return null;

    return {
      backend: "azure",
      pool,
      user: { id: claims.sub, email: student.email },
      profile: {
        id: claims.sub,
        rol: "estudiante",
        id_estudiante: student.id_estudiante,
        id_terapeuta: null,
        nombre_visible: student.nombre,
        isDemo: claims.session_type !== "authenticated" || student.codigo_universitario.startsWith("SYN-"),
      },
      isMobileStudent,
      supabase: null,
    };
  }

  if (claims.role === "terapeuta" && claims.id_terapeuta) {
    const code = claims.sub.startsWith("azure:therapist:")
      ? claims.sub.slice("azure:therapist:".length)
      : "";
    if (!code) return null;

    const result = await pool.request()
      .input("id", sql.Int, claims.id_terapeuta)
      .input("code", sql.VarChar(20), code)
      .query<{
        id_terapeuta: number;
        codigo_terapeuta: string;
        nombre: string;
        email: string | null;
      }>([
        "SELECT id_terapeuta, codigo_terapeuta, nombre, email",
        "FROM oltp_resiliencia.terapeuta",
        "WHERE id_terapeuta = @id AND codigo_terapeuta = @code AND activo = 1;",
      ].join(" "));

    const therapist = result.recordset[0];
    if (!therapist) return null;

    return {
      backend: "azure",
      pool,
      user: { id: claims.sub, email: therapist.email },
      profile: {
        id: claims.sub,
        rol: "terapeuta",
        id_estudiante: null,
        id_terapeuta: therapist.id_terapeuta,
        nombre_visible: therapist.nombre,
        isDemo: claims.session_type !== "authenticated" || therapist.codigo_terapeuta.startsWith("SYN-"),
      },
      isMobileStudent,
      supabase: null,
    };
  }

  return null;
}

/** Azure takes precedence only when an Azure session cookie is present and valid. */
export async function getApplicationContext(): Promise<ApplicationContext> {
  const azureCookie = cookies().get(AZURE_SESSION_COOKIE)?.value;
  if (process.env.AZURE_SQL_APP_ENABLED === "true" && azureCookie) {
    const azure = await getAzureSessionContext();
    if (azure) return azure;

    // Fail closed: an invalid or expired Azure cookie must never fall through
    // to an unrelated Supabase identity that may still exist in the browser.
    const legacy = await getAuthContext();
    return {
      backend: "supabase",
      pool: null,
      user: null,
      profile: null,
      isMobileStudent: false,
      supabase: legacy.supabase,
    };
  }

  const legacy = await getAuthContext();
  return {
    backend: "supabase",
    pool: null,
    user: legacy.user,
    profile: legacy.profile,
    isMobileStudent: legacy.isMobileStudent,
    supabase: legacy.supabase,
  };
}
