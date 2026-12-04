import { Table, TableColumn, type QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { AddClaimClientReportedAt20261207000000 } from '../../../src/common/database/migrations/20261207000000AddClaimClientReportedAt.js';

function setup(existing: string[] = ['id', 'status']) {
  const added: TableColumn[] = [];
  const dropped: string[] = [];
  const queryRunner = {
    getTable: async (name: string) =>
      name === 'ad_reward_claims'
        ? new Table({ name, columns: existing.map((column) => ({ name: column, type: 'int' })) })
        : undefined,
    addColumn: async (_table: string, column: TableColumn) => { added.push(column); },
    dropColumn: async (_table: string, column: string) => { dropped.push(column); },
  } as unknown as QueryRunner;
  return { added, dropped, queryRunner };
}

describe('AddClaimClientReportedAt migration', () => {
  it('adds a nullable datetime(3) column and drops it on down', async () => {
    const { added, dropped, queryRunner } = setup();
    const migration = new AddClaimClientReportedAt20261207000000();
    await migration.up(queryRunner);
    expect(added[0]).toMatchObject({ name: 'client_reported_at', type: 'datetime', precision: 3, isNullable: true });
    await migration.down(queryRunner);
    expect(dropped).toEqual(['client_reported_at']);
  });

  it('does not touch a schema that already has the column', async () => {
    const { added, queryRunner } = setup(['id', 'client_reported_at']);
    await expect(new AddClaimClientReportedAt20261207000000().up(queryRunner)).rejects.toThrow('already exists');
    expect(added).toEqual([]);
  });
});
