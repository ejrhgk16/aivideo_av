import { Table, TableColumn, type MigrationInterface, type QueryRunner } from 'typeorm';

const AD_UNIT_CHANGE_COLUMNS = [
  'previous_ad_unit_id_android',
  'ad_unit_id_android',
  'previous_ad_unit_id_ios',
  'ad_unit_id_ios',
] as const;

/**
 * Admin audit trail for the two pre-launch operator jobs (재평가 169·170, 해결안 173):
 * - ad_reward_offer_changes gets the ad unit before/after, so linking or swapping an AdMob unit from the admin screen is
 *   recorded like a reward-points change. Rows written before this migration keep NULL there (unit not recorded).
 * - guardian_consent_changes: append-only log of each guardian consent status change an operator makes, with what it
 *   was based on (evidence_note). The admin writes the users row and this row in one transaction (back/README.md).
 */
export class AddAdUnitChangesAndGuardianConsentChanges20261208000000 implements MigrationInterface {
  name = 'AddAdUnitChangesAndGuardianConsentChanges20261208000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const changes = await queryRunner.getTable('ad_reward_offer_changes');
    if (!changes) throw new Error('ad_reward_offer_changes is required.');
    if (AD_UNIT_CHANGE_COLUMNS.some((column) => changes.findColumnByName(column))) {
      throw new Error('ad_reward_offer_changes ad unit columns already exist; inspect the schema before migrating.');
    }
    if (await queryRunner.hasTable('guardian_consent_changes')) {
      throw new Error('guardian_consent_changes already exists; inspect the schema before migrating.');
    }

    await queryRunner.addColumns(
      'ad_reward_offer_changes',
      AD_UNIT_CHANGE_COLUMNS.map(
        (name) => new TableColumn({ name, type: 'varchar', length: '100', isNullable: true }),
      ),
    );

    await queryRunner.createTable(new Table({
      name: 'guardian_consent_changes',
      engine: 'InnoDB',
      columns: [
        { name: 'id', type: 'int', unsigned: true, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'user_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'operator_user_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'previous_status', type: 'varchar', length: '16', isNullable: false },
        { name: 'status', type: 'varchar', length: '16', isNullable: false },
        { name: 'evidence_note', type: 'varchar', length: '500', isNullable: false },
        { name: 'created_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
        { name: 'updated_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
      ],
      indices: [{ name: 'idx_guardian_consent_changes_user_created', columnNames: ['user_id', 'created_at'] }],
    }));
    // TypeORM's MySQL driver does not create CHECK constraints from columns; follow the earlier migrations.
    await queryRunner.query(
      "ALTER TABLE `guardian_consent_changes` ADD CONSTRAINT `chk_guardian_consent_changes_status` CHECK (previous_status IN ('NONE','PENDING','GRANTED') AND status IN ('NONE','PENDING','GRANTED'))",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('guardian_consent_changes', true);
    for (const column of [...AD_UNIT_CHANGE_COLUMNS].reverse()) {
      await queryRunner.dropColumn('ad_reward_offer_changes', column);
    }
  }
}
