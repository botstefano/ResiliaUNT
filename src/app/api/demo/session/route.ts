import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { DEMO_SESSION_COOKIE, DEMO_SESSION_SECONDS, signDemoSession } from "@/lib/auth/demo-session";
import { AZURE_SESSION_COOKIE } from "@/lib/azure-sql/app-context";
import { getAzureSqlPool } from "@/lib/azure-sql/client";

export const dynamic = "force-dynamic";
const schema = z.object({
  role: z.enum(["estudiante", "terapeuta"]),
  id: z.coerce.number().int().positive(),
});

export async function POST(request: Request) {
  if (process.env.DEMO_MODE_ENABLED !== "true") {
    return NextResponse.json({ error: "El modo de demostración está deshabilitado." }, { status: 404 });
  }
  if (!process.env.DEMO_SESSION_SECRET) {
    return NextResponse.json({ error: "Falta configurar el secreto del modo demo en el servidor." }, { status: 503 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Selecciona un perfil sintético válido." }, { status: 400 });

  if (process.env.AZURE_SQL_APP_ENABLED === "true") {
    try {
      const pool = await getAzureSqlPool();
      let claims;

      if (parsed.data.role === "estudiante") {
        const result = await pool.request()
          .input("id", parsed.data.id)
          .query<{
            id_estudiante: number; codigo_universitario: string; nombre: string;
          }>(`
            SELECT id_estudiante, codigo_universitario, nombre
            FROM oltp_resiliencia.estudiante
            WHERE id_estudiante = @id
              AND codigo_universitario LIKE 'SYN-2026-%'
              AND activo = 1;
          `);
        const student = result.recordset[0];
        if (!student) return NextResponse.json({ error: "El estudiante sintético no existe o está inactivo." }, { status: 404 });
        claims = {
          sub: "azure:student:" + student.codigo_universitario,
          role: "estudiante" as const,
          id_estudiante: Number(student.id_estudiante),
          id_terapeuta: null,
          nombre_visible: student.nombre,
          exp: Math.floor(Date.now() / 1000) + DEMO_SESSION_SECONDS,
        };
      } else {
        const result = await pool.request()
          .input("id", parsed.data.id)
          .query<{
            id_terapeuta: number; codigo_terapeuta: string; nombre: string;
          }>(`
            SELECT id_terapeuta, codigo_terapeuta, nombre
            FROM oltp_resiliencia.terapeuta
            WHERE id_terapeuta = @id
              AND codigo_terapeuta LIKE 'SYN-TER-%'
              AND activo = 1;
          `);
        const therapist = result.recordset[0];
        if (!therapist) return NextResponse.json({ error: "El terapeuta sintético no existe o está inactivo." }, { status: 404 });
        claims = {
          sub: "azure:therapist:" + therapist.codigo_terapeuta,
          role: "terapeuta" as const,
          id_estudiante: null,
          id_terapeuta: Number(therapist.id_terapeuta),
          nombre_visible: therapist.nombre,
          exp: Math.floor(Date.now() / 1000) + DEMO_SESSION_SECONDS,
        };
      }

      const response = NextResponse.json({ ok: true, destination: "/portal" });
      const cookieOptions = {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax" as const,
        path: "/",
        maxAge: DEMO_SESSION_SECONDS,
      };
      response.cookies.set(AZURE_SESSION_COOKIE, signDemoSession(claims), cookieOptions);
      response.cookies.set(DEMO_SESSION_COOKIE, "", { ...cookieOptions, maxAge: 0, expires: new Date(0) });
      response.cookies.set("resilia_mobile_student", "", { ...cookieOptions, maxAge: 0, expires: new Date(0) });
      return response;
    } catch (error) {
      console.error("No se pudo crear la sesión sintética de Azure SQL:", error);
      return NextResponse.json({ error: "No se pudo iniciar la sesión. Revisa la conexión con Azure SQL." }, { status: 503 });
    }
  }

  try {
    const supabase = createSupabaseAdminClient();
    let claims;

    if (parsed.data.role === "estudiante") {
      const { data, error } = await supabase.schema("oltp_resiliencia").from("estudiante")
        .select("id_estudiante, codigo_universitario, nombre_visible")
        .eq("id_estudiante", parsed.data.id).like("codigo_universitario", "DEMO-%")
        .eq("activo", true).maybeSingle();
      if (error || !data) return NextResponse.json({ error: "El estudiante demo no existe o está inactivo." }, { status: 404 });

      claims = {
        sub: "demo:student:" + data.codigo_universitario,
        role: "estudiante" as const,
        id_estudiante: Number(data.id_estudiante),
        id_terapeuta: null,
        nombre_visible: data.nombre_visible,
        exp: Math.floor(Date.now() / 1000) + DEMO_SESSION_SECONDS,
      };
    } else {
      const { data, error } = await supabase.schema("oltp_resiliencia").from("terapeuta")
        .select("id_terapeuta, codigo_terapeuta, nombre")
        .eq("id_terapeuta", parsed.data.id).like("codigo_terapeuta", "DEMO-%")
        .eq("activo", true).maybeSingle();
      if (error || !data) return NextResponse.json({ error: "El terapeuta demo no existe o está inactivo." }, { status: 404 });

      claims = {
        sub: "demo:therapist:" + data.codigo_terapeuta,
        role: "terapeuta" as const,
        id_estudiante: null,
        id_terapeuta: Number(data.id_terapeuta),
        nombre_visible: data.nombre,
        exp: Math.floor(Date.now() / 1000) + DEMO_SESSION_SECONDS,
      };
    }

    const response = NextResponse.json({ ok: true, destination: "/portal" });
    response.cookies.set(DEMO_SESSION_COOKIE, signDemoSession(claims), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: DEMO_SESSION_SECONDS,
    });
    // Las sesiones del selector web no deben conservar el marcador exclusivo de la app móvil.
    response.cookies.set("resilia_mobile_student", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      expires: new Date(0),
    });
    return response;
  } catch (error) {
    console.error("No se pudo crear la sesión demo:", error);
    return NextResponse.json({ error: "No se pudo iniciar la demostración. Revisa la configuración del servidor." }, { status: 503 });
  }
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(AZURE_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
  response.cookies.set(DEMO_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
  response.cookies.set("resilia_mobile_student", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}
