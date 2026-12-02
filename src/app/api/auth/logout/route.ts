import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AZURE_SESSION_COOKIE } from "@/lib/azure-sql/app-context";

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch (error) {
    // El cierre Azure no debe depender de que Supabase esté disponible.
    console.warn("No se pudo cerrar una sesión legacy de Supabase:", error);
  }

  const response = NextResponse.redirect(new URL("/login", request.url), { status: 303 });
  const expired = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };
  response.cookies.set(AZURE_SESSION_COOKIE, "", expired);
  response.cookies.set("resilia_demo_session", "", expired);
  response.cookies.set("resilia_mobile_student", "", expired);
  return response;
}
