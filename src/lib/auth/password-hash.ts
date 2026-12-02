import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, KEY_LENGTH, SCRYPT, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

/**
 * Stores a versioned scrypt hash. The encoded value is compatible with
 * NVARCHAR(255) and contains no plaintext password.
 */
export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    throw new Error("La contraseña debe tener entre 12 y 256 caracteres.");
  }

  const salt = randomBytes(SALT_LENGTH);
  const derived = await deriveKey(password, salt);
  return [
    "scrypt",
    String(SCRYPT.N),
    String(SCRYPT.r),
    String(SCRYPT.p),
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

/** Constant-time verification; malformed or unsupported hashes fail closed. */
export async function verifyPassword(password: string, encoded: string | null | undefined): Promise<boolean> {
  if (typeof password !== "string" || !encoded || encoded.length > 255) return false;

  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const [, n, r, p, saltText, derivedText] = parts;
  if (n !== String(SCRYPT.N) || r !== String(SCRYPT.r) || p !== String(SCRYPT.p)) return false;

  try {
    const salt = Buffer.from(saltText, "base64url");
    const expected = Buffer.from(derivedText, "base64url");
    if (salt.length !== SALT_LENGTH || expected.length !== KEY_LENGTH) return false;

    const actual = await deriveKey(password, salt);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
