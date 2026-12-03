import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Production rewarded-ad offers. The uuids match the development seed (seed/initialData.ts) so a DB that was seeded
 * keeps one row per offer. AdMob SSV only grants when the ad unit's reward amount equals reward_points.
 */
const offers = [
  { uuid: '00000009-0000-4000-8000-000000000001', code: 'AD_REWARD_DEFAULT', rewardPoints: 20, dailyLimit: 5 },
  { uuid: '00000009-0000-4000-8000-000000000002', code: 'AD_REWARD_BONUS', rewardPoints: 50, dailyLimit: 2 },
] as const;

export class SeedAdRewardOffers20261205000000 implements MigrationInterface {
  name = 'SeedAdRewardOffers20261205000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const offer of offers) {
      // Raw SQL: QueryBuilder's orUpdate cannot express a no-op update. An existing row (same uuid or code) is kept
      // as is, so re-running never overwrites points, limits, or the active flag an operator changed in the admin.
      await queryRunner.query(
        'INSERT INTO `ad_reward_offers` (`uuid`, `code`, `reward_points`, `daily_limit`, `is_active`) VALUES (?, ?, ?, ?, 1) ' +
          'ON DUPLICATE KEY UPDATE `id` = `id`',
        [offer.uuid, offer.code, offer.rewardPoints, offer.dailyLimit],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // There are no foreign keys; an offer that claims point to stays so claim history keeps its offer.
    await queryRunner.manager
      .createQueryBuilder()
      .delete()
      .from('ad_reward_offers')
      .where('uuid IN (:...uuids)', { uuids: offers.map(({ uuid }) => uuid) })
      .andWhere('NOT EXISTS (SELECT 1 FROM `ad_reward_claims` c WHERE c.`ad_reward_offer_id` = `ad_reward_offers`.`id`)')
      .execute();
  }
}
