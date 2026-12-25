import { TableColumn, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Pre-launch fixes:
 * - ad_reward_offers.ad_unit_id_android / ad_unit_id_ios: each offer is paid through its own AdMob unit, because
 *   AdMob sends the unit's reward amount and the server only grants when it equals reward_points.
 *   Existing offers get no unit, so they stay hidden under AdMob until an operator links a unit.
 * - ad_reward_claims.reward_points: the amount promised at start is paid even if the offer is edited meanwhile.
 * - users.guardian_consent_status / guardian_consent_updated_at: paid features stay closed for users under 14
 *   until consent is GRANTED.
 */
export class AddAdUnitsAndGuardianConsent20261206000000 implements MigrationInterface {
  name = 'AddAdUnitsAndGuardianConsent20261206000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const offers = await queryRunner.getTable('ad_reward_offers');
    const claims = await queryRunner.getTable('ad_reward_claims');
    const users = await queryRunner.getTable('users');
    if (!offers || !claims || !users) throw new Error('ad_reward_offers, ad_reward_claims and users are required.');
    if (
      offers.findColumnByName('ad_unit_id_android') ||
      offers.findColumnByName('ad_unit_id_ios') ||
      claims.findColumnByName('reward_points') ||
      users.findColumnByName('guardian_consent_status') ||
      users.findColumnByName('guardian_consent_updated_at')
    ) {
      throw new Error('ad unit / guardian consent columns already exist; inspect the schema before migrating.');
    }

    await queryRunner.addColumns('ad_reward_offers', [
      new TableColumn({ name: 'ad_unit_id_android', type: 'varchar', length: '100', isNullable: true }),
      new TableColumn({ name: 'ad_unit_id_ios', type: 'varchar', length: '100', isNullable: true }),
    ]);
    await queryRunner.addColumn(
      'ad_reward_claims',
      new TableColumn({ name: 'reward_points', type: 'int', isNullable: true }),
    );
    await queryRunner.addColumns('users', [
      new TableColumn({ name: 'guardian_consent_status', type: 'varchar', length: '16', default: "'NONE'", isNullable: false }),
      new TableColumn({ name: 'guardian_consent_updated_at', type: 'datetime', precision: 3, isNullable: true }),
    ]);
    // TypeORM's MySQL driver does not create CHECK constraints from columns; follow the earlier migrations.
    await queryRunner.query(
      "ALTER TABLE `users` ADD CONSTRAINT `chk_users_guardian_consent_status` CHECK (guardian_consent_status IN ('NONE','PENDING','GRANTED'))",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `users` DROP CHECK `chk_users_guardian_consent_status`');
    await queryRunner.dropColumn('users', 'guardian_consent_updated_at');
    await queryRunner.dropColumn('users', 'guardian_consent_status');
    await queryRunner.dropColumn('ad_reward_claims', 'reward_points');
    await queryRunner.dropColumn('ad_reward_offers', 'ad_unit_id_ios');
    await queryRunner.dropColumn('ad_reward_offers', 'ad_unit_id_android');
  }
}
