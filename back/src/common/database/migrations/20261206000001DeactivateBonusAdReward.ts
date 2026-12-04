import type { MigrationInterface, QueryRunner } from 'typeorm';

const BONUS_OFFER = { uuid: '00000009-0000-4000-8000-000000000002', code: 'AD_REWARD_BONUS' } as const;

/**
 * Launch ships the 20P offer only. SeedAdRewardOffers20261205000000 inserted AD_REWARD_BONUS (50P) as active, and the
 * app has no ad unit with a 50 reward amount yet, so this turns it off on databases that already ran that seed.
 * Claim history and the row itself are kept; an operator can turn it back on in the admin once it has its own unit.
 */
export class DeactivateBonusAdReward20261206000001 implements MigrationInterface {
  name = 'DeactivateBonusAdReward20261206000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'UPDATE `ad_reward_offers` SET `is_active` = 0, `updated_at` = CURRENT_TIMESTAMP(3) WHERE `uuid` = ? AND `code` = ? AND `is_active` = 1',
      [BONUS_OFFER.uuid, BONUS_OFFER.code],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Restores the state SeedAdRewardOffers left (active). If an operator had already turned it off before `up`,
    // turn it off again in the admin after reverting.
    await queryRunner.query(
      'UPDATE `ad_reward_offers` SET `is_active` = 1, `updated_at` = CURRENT_TIMESTAMP(3) WHERE `uuid` = ? AND `code` = ? AND `is_active` = 0',
      [BONUS_OFFER.uuid, BONUS_OFFER.code],
    );
  }
}
