import "server-only";

import sql from "mssql";

let poolPromise: Promise<sql.ConnectionPool> | null = null;

function buildSqlConfig(): sql.config {
  const server = process.env.AZURE_SQL_SERVER;
  const database = process.env.AZURE_SQL_DATABASE;
  const user = process.env.AZURE_SQL_USER;
  const password = process.env.AZURE_SQL_PASSWORD;
  const port = Number(process.env.AZURE_SQL_PORT ?? "1433");

  const missing = [
    !server && "AZURE_SQL_SERVER",
    !database && "AZURE_SQL_DATABASE",
    !user && "AZURE_SQL_USER",
    !password && "AZURE_SQL_PASSWORD",
  ].filter(Boolean);

  if (missing.length > 0) {
    throw new Error(`Azure SQL is not configured. Missing: ${missing.join(", ")}`);
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("AZURE_SQL_PORT must be a valid TCP port.");
  }

  return {
    server: server!,
    port,
    database: database!,
    user: user!,
    password: password!,
    connectionTimeout: 60_000,
    requestTimeout: 30_000,
    pool: {
      min: 0,
      max: 2,
      // Release idle TCP sessions so Azure SQL Serverless can auto-pause.
      idleTimeoutMillis: 15_000,
    },
    options: {
      encrypt: process.env.AZURE_SQL_ENCRYPT !== "false",
      trustServerCertificate:
        process.env.AZURE_SQL_TRUST_SERVER_CERTIFICATE === "true",
      enableArithAbort: true,
    },
  };
}

/**
 * Returns a process-level pool. The small pool and short idle timeout are
 * intentional: this project uses Azure SQL Serverless with auto-pause.
 * Import this module only from server-side code.
 */
export function getAzureSqlPool(): Promise<sql.ConnectionPool> {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(buildSqlConfig());

    pool.on("error", (error) => {
      console.error("[azure-sql] Connection pool error:", {
        code: error.code,
        message: error.message,
      });
    });

    poolPromise = pool.connect().catch((error: unknown) => {
      poolPromise = null;
      throw error;
    });
  }

  return poolPromise;
}
