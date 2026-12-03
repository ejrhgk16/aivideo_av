import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Verifies users.password written by the backend (back/src/identity/passwordHash.ts):
 * `scrypt$N$r$p$saltBase64$hashBase64`. admin cannot import back/, so keep the two in step.
 */
const MAX_MEMORY = 64 * 1024 * 1024;

type Params = { N: number; r: number; p: number; salt: Buffer; key: Buffer };

function deriveKey(password: string, { N, r, p, salt, key }: Params): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFC"), salt, key.length, { N, r, p, maxmem: MAX_MEMORY + 1024 * 1024 }, (error, derived) =>
      error ? reject(error) : resolve(derived),
    );
  });
}

function parse(stored: string): Params | null {
  const [prefix, n, r, p, salt, key, ...rest] = stored.split("$");
  const params = { N: Number(n), r: Number(r), p: Number(p), salt: Buffer.from(salt ?? "", "base64"), key: Buffer.from(key ?? "", "base64") };
  const valid = prefix === "scrypt" && rest.length === 0 &&
    [params.N, params.r, params.p].every((value) => Number.isInteger(value) && value >= 1) &&
    params.N > 1 && (params.N & (params.N - 1)) === 0 && 128 * params.N * params.r <= MAX_MEMORY && params.p <= 16 &&
    params.salt.length >= 16 && params.key.length >= 16 && params.key.length <= 64;
  return valid ? params : null;
}

/** Same cost as the backend hash; used so a missing user or plaintext row takes as long as a real check. */
const DUMMY: Params = { N: 16384, r: 8, p: 1, salt: randomBytes(16), key: randomBytes(32) };

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const params = stored ? parse(stored) : null;
  if (!params) {
    await deriveKey(password, DUMMY);
    return false;
  }
  return timingSafeEqual(await deriveKey(password, params), params.key);
}
