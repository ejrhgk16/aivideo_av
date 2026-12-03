import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { SeedAdRewardOffers20261205000000 } from '../../../src/common/database/migrations/20261205000000SeedAdRewardOffers.js';
import { initialData } from '../../../src/common/database/seed/initialData.js';

function recordingRunner() {
  const query = vi.fn(async () => ({}));
  const builder = {
    delete: () => builder,
    from: vi.fn(() => builder),
    where: vi.fn(() => builder),
    andWhere: vi.fn(() => builder),
    execute: vi.fn(async () => ({})),
  };
  const queryRunner = { query, manager: { createQueryBuilder: () => builder } } as unknown as QueryRunner;
  return { queryRunner, query, builder };
}

describe('SeedAdRewardOffers migration', () => {
  it('inserts the seed offers with the seed uuids and never overwrites an existing row', async () => {
    const { queryRunner, query } = recordingRunner();
    await new SeedAdRewardOffers20261205000000().up(queryRunner);

    const params = query.mock.calls.map((call) => (call as unknown as [string, unknown[]])[1]);
    expect(params).toEqual(
      initialData.adRewardOffers.map(({ uuid, code, rewardPoints, dailyLimit }) => [uuid, code, rewardPoints, dailyLimit]),
    );
    for (const [sql] of query.mock.calls as unknown as [string][]) {
      // The only update on a duplicate uuid/code is a no-op, so operator edits survive a re-run.
      expect(sql).toMatch(/ON DUPLICATE KEY UPDATE `id` = `id`$/);
    }
  });

  it('deletes only its own offers that no claim points to', async () => {
    const { queryRunner, builder } = recordingRunner();
    await new SeedAdRewardOffers20261205000000().down(queryRunner);

    expect(builder.from).toHaveBeenCalledWith('ad_reward_offers');
    expect(builder.where).toHaveBeenCalledWith('uuid IN (:...uuids)', {
      uuids: initialData.adRewardOffers.map(({ uuid }) => uuid),
    });
    expect(builder.andWhere.mock.calls[0][0]).toMatch(/NOT EXISTS \(SELECT 1 FROM `ad_reward_claims`/);
  });
});
