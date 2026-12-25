import { TableColumn, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * ad_reward_claims.client_reported_at: set when the app calls complete on a claim that is still STARTED (for example
 * while the AdMob SSV is late). Such a claim is never handed out again by start, so a second ad is not tied to a
 * claim the first ad's SSV will close.
 */
export class AddClaimClientReportedAt20261207000000 implements MigrationInterface {
  name = 'AddClaimClientReportedAt20261207000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const claims = await queryRunner.getTable('ad_reward_claims');
    if (!claims) throw new Error('ad_reward_claims is required.');
    if (claims.findColumnByName('client_reported_at')) {
      throw new Error('ad_reward_claims.client_reported_at already exists; inspect the schema before migrating.');
    }
    await queryRunner.addColumn(
      'ad_reward_claims',
      new TableColumn({ name: 'client_reported_at', type: 'datetime', precision: 3, isNullable: true }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropColumn('ad_reward_claims', 'client_reported_at');
  }
}
