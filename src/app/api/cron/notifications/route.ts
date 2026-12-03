import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getAzureSqlPool } from "@/lib/azure-sql/client";
import { runScheduledStudentEmailNotifications } from "@/lib/email/scheduled-notifications";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isAuthorized(request: NextRequest): boolean {
  const expected = process.env.RESILIAUNT_CRON_SECRET?.trim();
  const authorization = request.headers.get("authorization") ?? "";
  if (!expected || !authorization.startsWith("Bearer ")) return false;

  const supplied = Buffer.from(authorization.slice("Bearer ".length), "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return supplied.length === expectedBuffer.length &&
    timingSafeEqual(supplied, expectedBuffer);
}

export async function POST(request: NextRequest) {
  if (!process.env.RESILIAUNT_CRON_SECRET) {
    return NextResponse.json(
      { ok: false, error: "La automatización no está configurada." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, error: "No autorizado." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (process.env.AZURE_SQL_APP_ENABLED !== "true") {
    return NextResponse.json(
      { ok: false, error: "El backend Azure SQL no está habilitado." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const pool = await getAzureSqlPool();
    const result = await runScheduledStudentEmailNotifications(pool);
    return NextResponse.json(
      { ok: true, result },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    console.error(
      "[scheduled-email] ejecución automática fallida:",
      error instanceof Error ? error.name : "unknown_error",
    );
    return NextResponse.json(
      { ok: false, error: "No se pudo ejecutar el proceso de notificaciones." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
