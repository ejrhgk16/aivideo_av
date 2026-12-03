import { randomBytes, scryptSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const setCookie = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { query } }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: setCookie, get: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { signIn, MIN_OPERATOR_PASSWORD_LENGTH } = await import("@/lib/auth");
const { verifyPassword } = await import("@/lib/password");

const PASSWORD = "operator-password-123";

/** Builds users.password the way back/src/identity/passwordHash.ts does. */
function backendHash(password: string) {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize("NFC"), salt, 32, { N: 16384, r: 8, p: 1 });
  return ["scrypt", 16384, 8, 1, salt.toString("base64"), key.toString("base64")].join("$");
}

function storedRow(password: string | null) {
  query.mockResolvedValue([[{ uuid: "operator-uuid", password }]]);
}

beforeEach(() => {
  query.mockReset();
  setCookie.mockReset();
  process.env.ADMIN_SESSION_SECRET = "test-secret-that-is-at-least-32-chars";
});

describe("verifyPassword", () => {
  it("accepts only the matching password for a backend hash", async () => {
    const stored = backendHash(PASSWORD);
    expect(stored).not.toContain(PASSWORD);
    await expect(verifyPassword(PASSWORD, stored)).resolves.toBe(true);
    await expect(verifyPassword(`${PASSWORD}x`, stored)).resolves.toBe(false);
  });

  it.each([null, "", PASSWORD, "scrypt$3$8$1$AAAA$AAAA"])("rejects a missing, plaintext, or malformed value %o", async (stored) => {
    await expect(verifyPassword(PASSWORD, stored)).resolves.toBe(false);
  });
});

describe("signIn", () => {
  it("signs in an operator whose stored password is a hash of the input", async () => {
    storedRow(backendHash(PASSWORD));
    await expect(signIn("operator", PASSWORD)).resolves.toEqual({ ok: true });
    expect(setCookie).toHaveBeenCalledTimes(1);
  });

  it("rejects a wrong password, a plaintext row, and an unknown operator", async () => {
    storedRow(backendHash(PASSWORD));
    await expect(signIn("operator", "wrong-password-123")).resolves.toEqual({ ok: false });

    storedRow(PASSWORD);
    await expect(signIn("operator", PASSWORD)).resolves.toEqual({ ok: false });

    query.mockResolvedValue([[]]);
    await expect(signIn("nobody", PASSWORD)).resolves.toEqual({ ok: false });
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("rejects passwords shorter than the operator minimum before querying the DB", async () => {
    const short = "a".repeat(MIN_OPERATOR_PASSWORD_LENGTH - 1);
    await expect(signIn("operator", short)).resolves.toEqual({ ok: false });
    expect(query).not.toHaveBeenCalled();
  });
});
