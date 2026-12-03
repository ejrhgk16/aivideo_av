import { describe, expect, it } from 'vitest';
import { hashPassword, isPasswordHash, verifyPassword } from '../../../src/identity/passwordHash.js';
import { hashFixturePassword } from '../../api/fixtureContext.mjs';

describe('password hashing', () => {
  it('stores a salted scrypt string, never the password itself, within VARCHAR(255)', async () => {
    const first = await hashPassword('correct horse');
    const second = await hashPassword('correct horse');

    expect(first).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/);
    expect(first).not.toContain('correct horse');
    expect(first.length).toBeLessThanOrEqual(255);
    expect(first).not.toBe(second);
    expect(isPasswordHash(first)).toBe(true);
    expect(isPasswordHash('admin')).toBe(false);
  });

  it('accepts only the matching password', async () => {
    const stored = await hashPassword('correct horse');

    await expect(verifyPassword('correct horse', stored)).resolves.toBe(true);
    await expect(verifyPassword('correct hors', stored)).resolves.toBe(false);
    await expect(verifyPassword('Correct horse', stored)).resolves.toBe(false);
  });

  it('treats composed and decomposed Unicode input as the same password', async () => {
    const stored = await hashPassword('비밀번호é');
    await expect(verifyPassword('비밀번호é', stored)).resolves.toBe(true);
  });

  it.each([null, undefined, '', 'admin', 'scrypt$', 'scrypt$3$8$1$AAAA$AAAA', 'scrypt$1048576$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAA=='])(
    'rejects a missing, plaintext, or malformed stored value %o',
    async (stored) => {
      await expect(verifyPassword('admin', stored)).resolves.toBe(false);
    },
  );

  it('verifies hashes written by the API test fixture with the same format', async () => {
    await expect(verifyPassword('fixture-password', hashFixturePassword('fixture-password'))).resolves.toBe(true);
  });
});
