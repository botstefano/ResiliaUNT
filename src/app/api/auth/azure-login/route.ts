import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import sql from "mssql";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { AZURE_SESSION_COOKIE } from "@/lib/azure-sql/app-context";
import { DEMO_SESSION_COOKIE, DEMO_SESSION_SECONDS, signDemoSession, type DemoSessionClaims } from "@/lib/auth/demo-session";
import { verifyPassword } from "@/lib/auth/password-hash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z.string().trim().email().max(150),
  password: z.string().min(1).max(256),
  redirectTo: z.enum(["/portal", "/movil/estudiante"]).optional(),
});

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const attempts = new Map<string, { count: number; resetAt: number }>();

function requestKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return request.headers.get("x-real-ip")?.trim() || forwarded || "unknown";
}

/** Best-effort per-instance guard; production deployments should add shared rate limiting. */
function isRateLimited(key: string): boolean {
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    if (attempts.size > 5000) {
      for (const [entry, state] of attempts) {
        if (state.resetAt <= now) attempts.delete(entry);
      }
    }
    return false;
  }
  current.count += 1;
  return current.count > MAX_ATTEMPTS;
}

function clearAttempts(key: string): void {
  attempts.delete(key);
}

type CredentialRow = {
  tipo_cuenta: string;
  id_estudiante: number | null;
  id_terapeuta: number | null;
  codigo_usuario: string;
  password_hash: string | null;
  activo: boolean;
};

export async function POST(request: NextRequest) {
  if (process.env.AZURE_SQL_APP_ENABLED !== "true") {
    return NextResponse.json({ error: "El inicio de sesión Azure todavía no está habilitado." }, { status: 404 });
  }

  const key = requestKey(request);
  if (isRateLimited(key)) {
    return NextResponse.json(
      { error: "Demasiados intentos. Espera unos minutos antes de volver a intentarlo." },
      { status: 429, headers: { "Retry-After": "900", "Cache-Control": "no-store" } },
    );
  }

  const parsed = loginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Introduce un correo y una contraseña válidos." }, { status: 400 });
  }

  const email = parsed.data.email.toLowerCase();
  const password = parsed.data.password;
  const redirectTo = parsed.data.redirectTo ?? "/portal";

  try {
    const pool = await getAzureSqlPool();
    const credentialResult = await pool.request()
      .input("email", sql.NVarChar(150), email)
      .execute("oltp_resiliencia.usp_obtener_credencial");

    const credential = credentialResult.recordset[0] as CredentialRow | undefined;
    const passwordValid = credential?.activo === true && credential.password_hash
      ? await verifyPassword(password, credential.password_hash)
      : false;

    if (!credential || !passwordValid) {
      return NextResponse.json(
        { error: "Correo o contraseña incorrectos." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    let claims: DemoSessionClaims | null = null;
    if (credential.tipo_cuenta === "estudiante" && credential.id_estudiante) {
      const result = await pool.request()
        .input("id", sql.Int, credential.id_estudiante)
        .query<{ nombre: string; email: string | null }>([
          "SELECT nombre, email",
          "FROM oltp_resiliencia.estudiante",
          "WHERE id_estudiante = @id AND activo = 1;",
        ].join(" "));
      const student = result.recordset[0];
      if (!student) return NextResponse.json({ error: "La cuenta no está disponible." }, { status: 401 });
      claims = {
        sub: "azure:student:" + credential.codigo_usuario,
        role: "estudiante",
        id_estudiante: Number(credential.id_estudiante),
        id_terapeuta: null,
        nombre_visible: student.nombre,
        exp: Math.floor(Date.now() / 1000) + DEMO_SESSION_SECONDS,
        session_type: "authenticated",
      };
    } else if (credential.tipo_cuenta === "terapeuta" && credential.id_terapeuta) {
      if (redirectTo === "/movil/estudiante") {
        return NextResponse.json({ error: "La aplicación móvil está reservada a cuentas de estudiante." }, { status: 403 });
      }
      const result = await pool.request()
        .input("id", sql.Int, credential.id_terapeuta)
        .query<{ nombre: string; email: string | null }>([
          "SELECT nombre, email",
          "FROM oltp_resiliencia.terapeuta",
          "WHERE id_terapeuta = @id AND activo = 1;",
        ].join(" "));
      const therapist = result.recordset[0];
      if (!therapist) return NextResponse.json({ error: "La cuenta no está disponible." }, { status: 401 });
      claims = {
        sub: "azure:therapist:" + credential.codigo_usuario,
        role: "terapeuta",
        id_estudiante: null,
        id_terapeuta: Number(credential.id_terapeuta),
        nombre_visible: therapist.nombre,
        exp: Math.floor(Date.now() / 1000) + DEMO_SESSION_SECONDS,
        session_type: "authenticated",
      };
    }

    if (!claims) {
      return NextResponse.json({ error: "La cuenta no tiene un perfil compatible." }, { status: 403 });
    }

    clearAttempts(key);
    const response = NextResponse.json({ ok: true, destination: redirectTo });
    const cookieOptions = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
      maxAge: DEMO_SESSION_SECONDS,
    };
    response.cookies.set(AZURE_SESSION_COOKIE, signDemoSession(claims), cookieOptions);
    response.cookies.set(DEMO_SESSION_COOKIE, "", {
      ...cookieOptions,
      maxAge: 0,
      expires: new Date(0),
    });
    if (redirectTo === "/movil/estudiante") {
      response.cookies.set("resilia_mobile_student", "1", cookieOptions);
    } else {
      response.cookies.set("resilia_mobile_student", "", {
        ...cookieOptions,
        maxAge: 0,
        expires: new Date(0),
      });
    }
    return response;
  } catch (error) {
    const code = typeof error === "object" && error !== null && "number" in error
      ? Number(error.number)
      : 0;
    // Do not log emails, hashes, submitted passwords, SQL text, or connection details.
    console.error("[azure-login] Authentication lookup failed:", { code });
    return NextResponse.json(
      { error: "No se pudo completar el inicio de sesión. Inténtalo nuevamente." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
