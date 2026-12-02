import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../src/lib/auth/password-hash";

describe("Azure SQL password hashes", () => {
  it("verifies the password that was hashed", async () => {
    const hash = await hashPassword("ResiliaUNT-Test-Password-2026!");
    expect(hash.startsWith("scrypt$32768$8$1$")).toBe(true);
    expect(hash.length).toBeLessThanOrEqual(255);
    await expect(verifyPassword("ResiliaUNT-Test-Password-2026!", hash)).resolves.toBe(true);
  });

  it("rejects a different password", async () => {
    const hash = await hashPassword("ResiliaUNT-Test-Password-2026!");
    await expect(verifyPassword("incorrect-password", hash)).resolves.toBe(false);
  });

  it("fails closed for null, malformed and unsupported hashes", async () => {
    await expect(verifyPassword("anything", null)).resolves.toBe(false);
    await expect(verifyPassword("anything", "not-a-hash")).resolves.toBe(false);
    await expect(verifyPassword("anything", "bcrypt$placeholder")).resolves.toBe(false);
  });

  it("rejects passwords outside the allowed length", async () => {
    await expect(hashPassword("short")).rejects.toThrow();
  });
});
