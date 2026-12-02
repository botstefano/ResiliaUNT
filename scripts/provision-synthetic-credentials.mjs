import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sql from "mssql";

const scryptAsync = promisify(scrypt);
const PASSWORD_LENGTH_BYTES = 18;
const KEY_LENGTH = 32;
const SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function escapeCsv(value) {
  return '"' + String(value ?? "").replaceAll('"', '""') + '"';
}

async function makePasswordHash(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_LENGTH, SCRYPT_OPTIONS);
  return [
    "scrypt",
    String(SCRYPT_OPTIONS.N),
    String(SCRYPT_OPTIONS.r),
    String(SCRYPT_OPTIONS.p),
    salt.toString("base64url"),
    Buffer.from(key).toString("base64url"),
  ].join("$");
}

async function main() {
  const server = process.env.AZURE_SQL_SERVER || "sql-resiliaunt1.database.windows.net";
  const database = process.env.AZURE_SQL_DATABASE || "ResiliaUNT_DB";
  const user = process.env.AZURE_SQL_USER || "resilia_api";
  const password = process.env.AZURE_SQL_PASSWORD;

  if (!password) {
    throw new Error("Define AZURE_SQL_PASSWORD localmente antes de ejecutar este script.");
  }
  if (user !== "resilia_api") {
    throw new Error("Este proceso debe conectarse con el usuario de mínimo privilegio resilia_api.");
  }

  const pool = await sql.connect({
    server,
    port: Number(process.env.AZURE_SQL_PORT || 1433),
    database,
    user,
    password,
    connectionTimeout: 60000,
    requestTimeout: 30000,
    pool: { min: 0, max: 2, idleTimeoutMillis: 15000 },
    options: { encrypt: true, trustServerCertificate: false, enableArithAbort: true },
  });

  let transaction;
  let tempPath;
  let committed = false;
  try {
    const [studentsResult, therapistsResult] = await Promise.all([
      pool.request().query(
        "SELECT id_estudiante AS id, codigo_universitario AS codigo, nombre, email " +
        "FROM oltp_resiliencia.v_cuentas_estudiantes " +
        "WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo = 1 AND email IS NOT NULL " +
        "ORDER BY codigo_universitario;"
      ),
      pool.request().query(
        "SELECT id_terapeuta AS id, codigo_terapeuta AS codigo, nombre, email " +
        "FROM oltp_resiliencia.v_cuentas_terapeutas " +
        "WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo = 1 AND email IS NOT NULL " +
        "ORDER BY codigo_terapeuta;"
      ),
    ]);

    const accounts = [
      ...studentsResult.recordset.map((row) => ({ ...row, tipo: "estudiante" })),
      ...therapistsResult.recordset.map((row) => ({ ...row, tipo: "terapeuta" })),
    ];

    if (studentsResult.recordset.length !== 200 || therapistsResult.recordset.length !== 3) {
      throw new Error(
        "Se esperaban exactamente 200 estudiantes y 3 terapeutas sintéticos activos. " +
        "No se modificó ninguna contraseña."
      );
    }

    const rotateArgument = process.argv.find((argument) => argument.startsWith("--rotate-email="));
    const rotateEmail = rotateArgument ? rotateArgument.slice("--rotate-email=".length).trim().toLowerCase() : null;
    const targetAccounts = rotateEmail
      ? accounts.filter((account) => account.email.toLowerCase() === rotateEmail)
      : accounts;

    if (rotateEmail && targetAccounts.length !== 1) {
      throw new Error("El correo indicado no corresponde a una única cuenta sintética activa. No se modificó ninguna contraseña.");
    }

    const pending = [];
    for (const account of targetAccounts) {
      const existing = await pool.request()
        .input("email", sql.NVarChar(150), account.email)
        .execute("oltp_resiliencia.usp_obtener_credencial");
      const storedHash = existing.recordset[0]?.password_hash;
      if (storedHash && !rotateEmail) continue;

      const temporaryPassword = randomBytes(PASSWORD_LENGTH_BYTES).toString("base64url");
      const passwordHash = await makePasswordHash(temporaryPassword);
      pending.push({ ...account, temporaryPassword, passwordHash });
    }

    if (!pending.length) {
      console.log("No hay perfiles sin contraseña. No se modificó ninguna cuenta.");
      return;
    }

    console.log("Perfiles sin contraseña detectados: " + pending.length);
    console.log(rotateEmail
      ? "Se rotará únicamente la contraseña de: " + rotateEmail
      : "Se generarán contraseñas únicas para hashes vacíos; las existentes no se reemplazarán.");
    const answer = await new Promise((resolve) => {
      process.stdout.write("Escribe PROVISION para continuar: ");
      process.stdin.setEncoding("utf8");
      process.stdin.once("data", (data) => resolve(String(data).trim()));
    });
    if (answer !== "PROVISION") {
      console.log("Operación cancelada. No se modificó ninguna cuenta.");
      return;
    }

    const privateDir = join(process.cwd(), ".private");
    mkdirSync(privateDir, { recursive: true });
    const fileName = "resiliaunt-credenciales-sinteticas-" +
      new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-") + ".csv";
    const finalPath = join(privateDir, fileName);
    tempPath = finalPath + ".tmp";

    const csvRows = [
      ["tipo_cuenta", "codigo", "nombre", "email", "contrasena_temporal"].map(escapeCsv).join(","),
      ...pending.map((row) => [
        row.tipo, row.codigo, row.nombre, row.email, row.temporaryPassword,
      ].map(escapeCsv).join(",")),
    ];
    writeFileSync(tempPath, "\uFEFF" + csvRows.join("\r\n"), { encoding: "utf8", mode: 0o600, flag: "wx" });

    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    for (const account of pending) {
      const proc = account.tipo === "estudiante"
        ? "oltp_resiliencia.usp_actualizar_hash_estudiante"
        : "oltp_resiliencia.usp_actualizar_hash_terapeuta";
      const idParameter = account.tipo === "estudiante" ? "id_estudiante" : "id_terapeuta";
      await new sql.Request(transaction)
        .input(idParameter, sql.Int, account.id)
        .input("password_hash", sql.NVarChar(255), account.passwordHash)
        .execute(proc);
    }
    await transaction.commit();
    transaction = null;
    committed = true;

    renameSync(tempPath, finalPath);
    tempPath = null;
    console.log("Credenciales creadas: " + pending.length);
    console.log("Archivo privado generado: " + finalPath);
    console.log("No se imprimieron contraseñas en la consola ni se guardaron en Git.");
    console.log("Guarda el CSV fuera del repositorio y elimínalo cuando hayas distribuido las credenciales.");
  } catch (error) {
    if (transaction) {
      try { await transaction.rollback(); } catch { /* The transaction may already be closed. */ }
    }
    if (tempPath && !committed) {
      try { rmSync(tempPath, { force: true }); } catch { /* Best-effort cleanup. */ }
    } else if (tempPath && committed) {
      console.error("Las contraseñas se conservaron en el archivo temporal:", tempPath);
    }
    const code = typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "CREDENTIAL_PROVISION_FAILED";
    console.error("No se pudieron provisionar las credenciales. Código:", code);
    throw new Error("Proceso cancelado; revisa que 007 y los permisos del usuario resilia_api estén instalados.");
  } finally {
    await pool.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Error inesperado.");
  process.exitCode = 1;
});
