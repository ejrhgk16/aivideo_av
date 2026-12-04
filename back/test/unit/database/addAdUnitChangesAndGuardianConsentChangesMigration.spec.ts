import { Table, TableColumn, type QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { AddAdUnitChangesAndGuardianConsentChanges20261208000000 } from '../../../src/common/database/migrations/20261208000000AddAdUnitChangesAndGuardianConsentChanges.js';

const UNIT_COLUMNS = ['previous_ad_unit_id_android', 'ad_unit_id_android', 'previous_ad_unit_id_ios', 'ad_unit_id_ios'];

function setup({ changeColumns = ['id', 'reward_points'], hasConsentTable = false } = {}) {
  const added: TableColumn[] = [];
  const dropped: string[] = [];
  const created: Table[] = [];
  const droppedTables: string[] = [];
  const queries: string[] = [];
  const queryRunner = {
    getTable: async (name: string) =>
      name === 'ad_reward_offer_changes'
        ? new Table({ name, columns: changeColumns.map((column) => ({ name: column, type: 'int' })) })
        : undefined,
    hasTable: async (name: string) => name === 'guardian_consent_changes' && hasConsentTable,
    addColumns: async (_table: string, columns: TableColumn[]) => { added.push(...columns); },
    dropColumn: async (_table: string, column: string) => { dropped.push(column); },
    createTable: async (table: Table) => { created.push(table); },
    dropTable: async (table: string) => { droppedTables.push(table); },
    query: async (sql: string) => { queries.push(sql); },
  } as unknown as QueryRunner;
  return { added, dropped, created, droppedTables, queries, queryRunner };
}

describe('AddAdUnitChangesAndGuardianConsentChanges migration', () => {
  it('adds nullable ad unit before/after columns and a guardian consent change log, and removes them on down', async () => {
    const { added, dropped, created, droppedTables, queries, queryRunner } = setup();
    const migration = new AddAdUnitChangesAndGuardianConsentChanges20261208000000();
    await migration.up(queryRunner);

    expect(added.map((column) => column.name)).toEqual(UNIT_COLUMNS);
    for (const column of added) expect(column).toMatchObject({ type: 'varchar', length: '100', isNullable: true });

    expect(created).toHaveLength(1);
    const table = created[0];
    expect(table.name).toBe('guardian_consent_changes');
    expect(table.columns.map((column) => column.name)).toEqual([
      'id', 'user_id', 'operator_user_id', 'previous_status', 'status', 'evidence_note', 'created_at', 'updated_at',
    ]);
    expect(table.findColumnByName('evidence_note')).toMatchObject({ type: 'varchar', length: '500', isNullable: false });
    expect(table.indices[0]).toMatchObject({ name: 'idx_guardian_consent_changes_user_created', columnNames: ['user_id', 'created_at'] });
    expect(queries).toEqual([expect.stringContaining('chk_guardian_consent_changes_status')]);

    await migration.down(queryRunner);
    expect(droppedTables).toEqual(['guardian_consent_changes']);
    expect(dropped).toEqual([...UNIT_COLUMNS].reverse());
  });

  it('does not touch a schema that already has the ad unit columns', async () => {
    const { added, created, queryRunner } = setup({ changeColumns: ['id', 'ad_unit_id_ios'] });
    await expect(new AddAdUnitChangesAndGuardianConsentChanges20261208000000().up(queryRunner)).rejects.toThrow('already exist');
    expect(added).toEqual([]);
    expect(created).toEqual([]);
  });

  it('does not touch a schema that already has the guardian consent change log', async () => {
    const { added, created, queryRunner } = setup({ hasConsentTable: true });
    await expect(new AddAdUnitChangesAndGuardianConsentChanges20261208000000().up(queryRunner)).rejects.toThrow('already exists');
    expect(added).toEqual([]);
    expect(created).toEqual([]);
  });
});
