import type { EntityManager, QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { hashPlaintextPasswords } from '../../../src/common/database/hashPasswords.js';
import { HashUserPasswords20261203000000 } from '../../../src/common/database/migrations/20261203000000HashUserPasswords.js';
import { hashPassword, isPasswordHash, verifyPassword } from '../../../src/identity/passwordHash.js';

type Row = { id: number; password: string | null };

/** Minimal users table behind the two QueryBuilder chains hashPlaintextPasswords uses. */
function usersTable(rows: Row[]) {
  const updates: Array<{ table: string; id: number }> = [];
  const manager = {
    createQueryBuilder: () => {
      let table = '';
      let values: Partial<Row> = {};
      const builder = {
        select: () => builder,
        addSelect: () => builder,
        from: (name: string) => { table = name; return builder; },
        where: (_sql: string, params?: { id: number }) => {
          if (params) {
            const row = rows.find(({ id }) => id === params.id)!;
            Object.assign(row, values);
            updates.push({ table, id: params.id });
          }
          return builder;
        },
        getRawMany: async () => (table === 'users' ? rows.filter(({ password }) => password !== null).map((row) => ({ ...row })) : []),
        update: (name: string) => { table = name; return builder; },
        set: (value: Partial<Row>) => { values = value; return builder; },
        execute: async () => ({}),
      };
      return builder;
    },
  } as unknown as EntityManager;
  return { manager, updates };
}

describe('HashUserPasswords migration', () => {
  it('hashes plaintext rows, keeps hashed and NULL rows, and changes nothing on a second run', async () => {
    const alreadyHashed = await hashPassword('kept-password');
    const rows: Row[] = [
      { id: 1, password: 'admin' },
      { id: 2, password: alreadyHashed },
      { id: 3, password: null },
      { id: 4, password: 'operator-password-123' },
    ];
    const { manager, updates } = usersTable(rows);

    await expect(hashPlaintextPasswords(manager)).resolves.toBe(2);
    expect(updates).toEqual([{ table: 'users', id: 1 }, { table: 'users', id: 4 }]);
    expect(rows.map(({ password }) => password === null || isPasswordHash(password))).toEqual([true, true, true, true]);
    expect(rows[0].password).not.toContain('admin');
    await expect(verifyPassword('admin', rows[0].password)).resolves.toBe(true);
    await expect(verifyPassword('operator-password-123', rows[3].password)).resolves.toBe(true);
    expect(rows[1].password).toBe(alreadyHashed);
    expect(rows[2].password).toBeNull();

    const snapshot = rows.map(({ password }) => password);
    await expect(hashPlaintextPasswords(manager)).resolves.toBe(0);
    expect(rows.map(({ password }) => password)).toEqual(snapshot);
  });

  it('runs the conversion in up and leaves hashes in place on down', async () => {
    const rows: Row[] = [{ id: 1, password: 'admin' }];
    const { manager } = usersTable(rows);
    const migration = new HashUserPasswords20261203000000();

    await migration.up({ manager } as QueryRunner);
    const hashed = rows[0].password;
    expect(isPasswordHash(hashed!)).toBe(true);

    await migration.down();
    expect(rows[0].password).toBe(hashed);
  });
});
