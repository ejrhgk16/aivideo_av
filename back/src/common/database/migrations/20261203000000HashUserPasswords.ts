import type { MigrationInterface, QueryRunner } from 'typeorm';

import { hashPlaintextPasswords } from '../hashPasswords.js';

export class HashUserPasswords20261203000000 implements MigrationInterface {
  name = 'HashUserPasswords20261203000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await hashPlaintextPasswords(queryRunner.manager);
  }

  public async down(): Promise<void> {
    // Irreversible: a hash cannot be turned back into the plaintext password, and the login code
    // no longer compares plaintext. Reverting this migration leaves the hashed values in place.
  }
}
