import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAzureSqlPool } from "@/lib/azure-sql/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hasValidToken(request: NextRequest): boolean {
  const expectedToken = process.env.AZURE_SQL_HEALTH_TOKEN;
  if (!expectedToken) return false;

  const provided = Buffer.from(
    request.headers.get("authorization") ?? "",
    "utf8",
  );
  const expected = Buffer.from(`Bearer ${expectedToken}`, "utf8");

  return (
    provided.length === expected.length &&
    timingSafeEqual(provided, expected)
  );
}

/**
 * Protected connectivity probe. It does not expose server errors, credentials,
 * or SQL metadata beyond the expected database name and UTC check time.
 */
export async function GET(request: NextRequest) {
  if (!process.env.AZURE_SQL_HEALTH_TOKEN) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  if (!hasValidToken(request)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  try {
    const pool = await getAzureSqlPool();
    const result = await pool
      .request()
      .query<{ databaseName: string; checkedAt: Date }>(
        "SELECT DB_NAME() AS databaseName, SYSUTCDATETIME() AS checkedAt;",
      );

    const row = result.recordset[0];

    return NextResponse.json({
      ok: true,
      database: row?.databaseName ?? null,
      checkedAt: row?.checkedAt ?? null,
    });
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : "AZURE_SQL_CONNECTION_FAILED";

    console.error("[azure-sql-health] Connection check failed:", code);

    return NextResponse.json(
      { ok: false, error: "No se pudo conectar con Azure SQL.", code },
      { status: 503 },
    );
  }
}
