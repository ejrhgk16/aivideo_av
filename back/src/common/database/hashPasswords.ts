import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { EntityManager } from 'typeorm';

import { hashPassword, isPasswordHash } from '../../identity/passwordHash.js';

/**
 * Replaces every plaintext users.password with an scrypt hash. Rows that already hold a hash
 * (by prefix) and NULL passwords (social-only users) are left alone, so running it again changes nothing.
 * Used by the HashUserPasswords migration and by `npm run db:hash-passwords` for synchronize-based dev DBs.
 */
export async function hashPlaintextPasswords(manager: EntityManager): Promise<number> {
  const rows = await manager
    .createQueryBuilder()
    .select('user.id', 'id')
    .addSelect('user.password', 'password')
    .from('users', 'user')
    .where('user.password IS NOT NULL')
    .getRawMany<{ id: number; password: string }>();

  const plaintext = rows.filter(({ password }) => !isPasswordHash(password));
  for (const { id, password } of plaintext) {
    await manager
      .createQueryBuilder()
      .update('users')
      .set({ password: await hashPassword(password) })
      .where('id = :id', { id })
      .execute();
  }
  return plaintext.length;
}

async function run(): Promise<void> {
  const { default: dataSource } = await import('./dataSource.js');
  try {
    await dataSource.initialize();
    const count = await dataSource.transaction(hashPlaintextPasswords);
    console.log(`Hashed ${count} plaintext password(s).`);
  } finally {
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run().catch((error: unknown) => {
    console.error('Password hashing failed.', error);
    process.exitCode = 1;
  });
}
