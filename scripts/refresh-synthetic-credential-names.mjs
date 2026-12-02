import { existsSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import sql from "mssql";

function parseCsv(source) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error("El CSV contiene un campo entrecomillado sin cerrar.");
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return '"' + text.replaceAll('"', '""') + '"';
}

function writeCsv(rows) {
  return "\uFEFF" + rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n") + "\r\n";
}

async function main() {
  const fileArgument = process.argv.find((argument) => argument.startsWith("--file="));
  const filePath = fileArgument ? resolve(fileArgument.slice("--file=".length).replace(/^["']|["']$/g, "")) : "";
  if (!filePath || !existsSync(filePath)) {
    throw new Error('Indica el CSV existente con --file="C:\\Users\\...\\resiliaunt-credenciales-sinteticas.csv".');
  }

  const password = process.env.AZURE_SQL_PASSWORD;
  if (!password) throw new Error("Define AZURE_SQL_PASSWORD localmente antes de ejecutar este script.");
  if ((process.env.AZURE_SQL_USER || "resilia_api") !== "resilia_api") {
    throw new Error("Este proceso debe conectarse con el usuario de mínimo privilegio resilia_api.");
  }

  const source = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const rows = parseCsv(source);
  if (rows.length !== 204) {
    throw new Error("Se esperaba una cabecera y 203 cuentas. El archivo no se modificó.");
  }

  const headers = rows[0].map((value) => value.trim().toLowerCase());
  const nameIndex = headers.indexOf("nombre");
  const emailIndex = headers.indexOf("email");
  const typeIndex = headers.indexOf("tipo_cuenta");
  if (nameIndex < 0 || emailIndex < 0 || typeIndex < 0) {
    throw new Error("El CSV no contiene las columnas tipo_cuenta, nombre y email.");
  }

  const seenEmails = new Set();
  const typeCounts = new Map();
  for (const row of rows.slice(1)) {
    if (row.length !== rows[0].length) {
      throw new Error("Una fila del CSV tiene un número de columnas inesperado.");
    }
    const email = String(row[emailIndex] ?? "").trim().toLowerCase();
    const type = String(row[typeIndex] ?? "").trim().toLowerCase();
    if (!email || seenEmails.has(email)) {
      throw new Error("El CSV contiene un correo vacío o duplicado. El archivo no se modificó.");
    }
    if (type !== "estudiante" && type !== "terapeuta") {
      throw new Error("El CSV contiene un tipo de cuenta desconocido. El archivo no se modificó.");
    }
    seenEmails.add(email);
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
  }
  if (typeCounts.get("estudiante") !== 200 || typeCounts.get("terapeuta") !== 3) {
    throw new Error("El CSV debe contener exactamente 200 estudiantes y 3 terapeutas. El archivo no se modificó.");
  }

  const pool = await sql.connect({
    server: process.env.AZURE_SQL_SERVER || "sql-resiliaunt1.database.windows.net",
    port: Number(process.env.AZURE_SQL_PORT || 1433),
    database: process.env.AZURE_SQL_DATABASE || "ResiliaUNT_DB",
    user: "resilia_api",
    password,
    connectionTimeout: 60000,
    requestTimeout: 30000,
    pool: { min: 0, max: 2, idleTimeoutMillis: 15000 },
    options: { encrypt: true, trustServerCertificate: false, enableArithAbort: true },
  });

  let tempPath = "";
  try {
    const [students, therapists] = await Promise.all([
      pool.request().query(
        "SELECT nombre, email FROM oltp_resiliencia.v_cuentas_estudiantes " +
        "WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1 AND email IS NOT NULL;"
      ),
      pool.request().query(
        "SELECT nombre, email FROM oltp_resiliencia.v_cuentas_terapeutas " +
        "WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1 AND email IS NOT NULL;"
      ),
    ]);

    const namesByEmail = new Map();
    for (const account of [...students.recordset, ...therapists.recordset]) {
      const email = String(account.email).trim().toLowerCase();
      if (!email || namesByEmail.has(email)) {
        throw new Error("Azure SQL devolvió un correo vacío o duplicado para los perfiles sintéticos.");
      }
      namesByEmail.set(email, String(account.nombre));
    }
    if (students.recordset.length !== 200 || therapists.recordset.length !== 3 || namesByEmail.size !== 203) {
      throw new Error("Azure SQL debe devolver 200 estudiantes y 3 terapeutas sintéticos activos.");
    }

    const updated = [rows[0]];
    for (const row of rows.slice(1)) {
      const email = String(row[emailIndex] ?? "").trim().toLowerCase();
      const name = namesByEmail.get(email);
      if (!name) throw new Error("No se pudo asociar una cuenta del CSV con el perfil actual. No se modificó el archivo.");
      row[nameIndex] = name;
      updated.push(row);
    }

    const tempDir = dirname(filePath);
    tempPath = resolve(tempDir, "." + Date.now() + ".resiliaunt-credentials.tmp");
    writeFileSync(tempPath, writeCsv(updated), { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(tempPath, filePath);
    tempPath = "";

    console.log("Nombres actualizados en las 203 filas del CSV.");
    console.log("Las contraseñas temporales no se mostraron ni se modificaron.");
    console.log("Archivo actualizado:", filePath);
  } catch (error) {
    if (tempPath) {
      try { rmSync(tempPath, { force: true }); } catch { /* Best-effort temporary-file cleanup. */ }
    }
    throw error;
  } finally {
    await pool.close();
  }
}

main().catch((error) => {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : "CSV_NAME_REFRESH_FAILED";
  console.error("No se pudo actualizar el CSV. Código:", code);
  console.error(error instanceof Error ? error.message : "Error inesperado.");
  process.exitCode = 1;
});
