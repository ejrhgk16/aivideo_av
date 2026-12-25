import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';

/** Append-only log of admin edits to ad_reward_offers: who changed what, from which values, and when. */
export class AddAdRewardOfferChanges20261205000001 implements MigrationInterface {
  name = 'AddAdRewardOfferChanges20261205000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('ad_reward_offer_changes')) {
      throw new Error('ad_reward_offer_changes already exists; inspect the schema before migrating.');
    }
    await queryRunner.createTable(new Table({
      name: 'ad_reward_offer_changes',
      engine: 'InnoDB',
      columns: [
        { name: 'id', type: 'int', unsigned: true, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'ad_reward_offer_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'operator_user_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'previous_reward_points', type: 'int', isNullable: false },
        { name: 'reward_points', type: 'int', isNullable: false },
        { name: 'previous_daily_limit', type: 'smallint', isNullable: false },
        { name: 'daily_limit', type: 'smallint', isNullable: false },
        { name: 'previous_is_active', type: 'tinyint', width: 1, isNullable: false },
        { name: 'is_active', type: 'tinyint', width: 1, isNullable: false },
        { name: 'created_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
        { name: 'updated_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
      ],
      indices: [{ name: 'idx_ad_reward_offer_changes_offer_created', columnNames: ['ad_reward_offer_id', 'created_at'] }],
    }));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('ad_reward_offer_changes', true);
  }
}
