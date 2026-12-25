import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { DeactivateBonusAdReward20261206000001 } from '../../../src/common/database/migrations/20261206000001DeactivateBonusAdReward.js';
import { initialData } from '../../../src/common/database/seed/initialData.js';

function recordingRunner() {
  const query = vi.fn(async () => ({}));
  return { queryRunner: { query } as unknown as QueryRunner, query };
}

const bonus = initialData.adRewardOffers.find(({ code }) => code === 'AD_REWARD_BONUS')!;

describe('DeactivateBonusAdReward migration', () => {
  it('ships the 50P offer turned off in the development seed', () => {
    expect(bonus).toMatchObject({ rewardPoints: 50, isActive: false });
    expect(initialData.adRewardOffers.find(({ code }) => code === 'AD_REWARD_DEFAULT')).toMatchObject({
      rewardPoints: 20,
      isActive: true,
    });
  });

  it('turns off only the seeded 50P row', async () => {
    const { queryRunner, query } = recordingRunner();
    await new DeactivateBonusAdReward20261206000001().up(queryRunner);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/^UPDATE `ad_reward_offers` SET `is_active` = 0, /);
    expect(sql).toMatch(/WHERE `uuid` = \? AND `code` = \? AND `is_active` = 1$/);
    expect(params).toEqual([bonus.uuid, 'AD_REWARD_BONUS']);
  });

  it('turns it back on when reverted', async () => {
    const { queryRunner, query } = recordingRunner();
    await new DeactivateBonusAdReward20261206000001().down(queryRunner);

    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/^UPDATE `ad_reward_offers` SET `is_active` = 1, /);
    expect(params).toEqual([bonus.uuid, 'AD_REWARD_BONUS']);
  });
});
