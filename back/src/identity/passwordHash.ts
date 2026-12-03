import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * users.password format: `scrypt$N$r$p$saltBase64$hashBase64` (about 90 chars, fits VARCHAR(255)).
 * admin/src/lib/password.ts and back/test/api/fixtureContext.mjs repeat this format; change them together.
 */
const PREFIX = 'scrypt';
const COST = 16384;
const BLOCK_SIZE = 8;
const PARALLELISM = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
/** Upper bound for scrypt memory (128 * N * r bytes) read back from a stored value. */
const MAX_MEMORY = 64 * 1024 * 1024;

type Params = { N: number; r: number; p: number; salt: Buffer; key: Buffer };

function deriveKey(password: string, { N, r, p, salt, key }: Params): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, key.length, { N, r, p, maxmem: MAX_MEMORY + 1024 * 1024 }, (error, derived) =>
      error ? reject(error) : resolve(derived),
    );
  });
}

export function isPasswordHash(value: string): boolean {
  return value.startsWith(`${PREFIX}$`);
}

export async function hashPassword(password: string): Promise<string> {
  const params = { N: COST, r: BLOCK_SIZE, p: PARALLELISM, salt: randomBytes(SALT_BYTES), key: Buffer.alloc(KEY_BYTES) };
  const key = await deriveKey(password, params);
  return [PREFIX, COST, BLOCK_SIZE, PARALLELISM, params.salt.toString('base64'), key.toString('base64')].join('$');
}

function parse(stored: string): Params | null {
  const [prefix, n, r, p, salt, key, ...rest] = stored.split('$');
  const params = { N: Number(n), r: Number(r), p: Number(p), salt: Buffer.from(salt ?? '', 'base64'), key: Buffer.from(key ?? '', 'base64') };
  const valid = prefix === PREFIX && rest.length === 0 &&
    [params.N, params.r, params.p].every((value) => Number.isInteger(value) && value >= 1) &&
    params.N > 1 && (params.N & (params.N - 1)) === 0 && 128 * params.N * params.r <= MAX_MEMORY && params.p <= 16 &&
    params.salt.length >= SALT_BYTES && params.key.length >= 16 && params.key.length <= 64;
  return valid ? params : null;
}

/** Same cost as a real hash, so a missing user or malformed row takes as long as a real check. */
const DUMMY: Params = { N: COST, r: BLOCK_SIZE, p: PARALLELISM, salt: randomBytes(SALT_BYTES), key: randomBytes(KEY_BYTES) };

/**
 * Returns false for a missing or malformed stored value after the same scrypt work,
 * so the response time does not reveal whether the account exists.
 */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const params = stored ? parse(stored) : null;
  if (!params) {
    await deriveKey(password, DUMMY);
    return false;
  }
  return timingSafeEqual(await deriveKey(password, params), params.key);
}
