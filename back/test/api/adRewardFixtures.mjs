import { randomUUID } from 'node:crypto';

const REWARD_POINTS = 20;
const DAILY_LIMIT = 2;
const TEST_AD_UNIT = 'ca-app-pub-3940256099942544/5224354917';

/** `dev` (default) expects client completion to grant; `admob` runs against a server that only grants via SSV. */
export function adRewardTestProvider(env = process.env) {
  const value = env.API_TEST_AD_REWARD_PROVIDER ?? 'dev';
  if (value !== 'dev' && value !== 'admob') throw new Error('API_TEST_AD_REWARD_PROVIDER must be dev or admob.');
  return value;
}

/** Run-owned offers and an already expired claim. Users and their claims/ledger are cleaned by the fixture context. */
export function createAdRewardFixtures({ db, runId }) {
  const offerUuids = [];

  return {
    async prepare({ entitled }) {
      // The shared fixture user starts with purchase points; reward checks start from an empty run-owned wallet.
      await db.execute('UPDATE wallets SET available_points = 0 WHERE user_id = ?', [entitled.id]);
      const offerUuid = randomUUID();
      const inactiveOfferUuid = randomUUID();
      offerUuids.push(offerUuid, inactiveOfferUuid);
      const code = `API_AD_${runId}`.slice(0, 46);
      await db.execute(
        // With AdMob an offer is listed only when it is linked to an ad unit; Google's public test unit is used here.
        `INSERT INTO ad_reward_offers (uuid, code, reward_points, daily_limit, is_active, ad_unit_id_android)
         VALUES (?, ?, ?, ?, 1, ?), (?, ?, ?, ?, 0, ?)`,
        [offerUuid, `${code}_A`, REWARD_POINTS, DAILY_LIMIT, TEST_AD_UNIT,
          inactiveOfferUuid, `${code}_I`, REWARD_POINTS, DAILY_LIMIT, TEST_AD_UNIT],
      );
      const [offers] = await db.execute('SELECT id FROM ad_reward_offers WHERE uuid = ?', [offerUuid]);
      const expiredClaimUuid = randomUUID();
      await db.execute(
        `INSERT INTO ad_reward_claims (uuid, user_id, ad_reward_offer_id, status, reward_date_kst, started_at)
         VALUES (?, ?, ?, 'STARTED', DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR)), DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 2 HOUR))`,
        [expiredClaimUuid, entitled.id, offers[0].id],
      );
      return {
        adOfferUuid: offerUuid, adInactiveOfferUuid: inactiveOfferUuid, adExpiredClaimUuid: expiredClaimUuid,
        adTestAdUnit: TEST_AD_UNIT,
      };
    },
    /**
     * Dev grants exactly two rewards (limit 2); SSV-only grants none from client calls. Only one claim per offer can be
     * open, so no third claim reaches the limit at completion (unit-tested in adRewardService.spec). Other users never change.
     */
    async verify({ provider, entitled, unentitled }) {
      const [wallets] = await db.execute(
        'SELECT user_id, available_points FROM wallets WHERE user_id IN (?, ?)', [entitled.id, unentitled.id]);
      const [ledger] = await db.execute(
        'SELECT wallet_user_id, transaction_type, amount, balance_after FROM point_transactions WHERE wallet_user_id IN (?, ?) ORDER BY id',
        [entitled.id, unentitled.id]);
      const [claims] = await db.execute(
        'SELECT user_id, status, reward_transaction_id FROM ad_reward_claims WHERE user_id IN (?, ?) ORDER BY id',
        [entitled.id, unentitled.id]);
      const pointsOf = userId => Number(wallets.find(row => row.user_id === userId)?.available_points);
      const rewards = ledger.filter(row => row.wallet_user_id === entitled.id)
        .map(row => `${row.transaction_type}:${row.amount}:${row.balance_after}`);
      const completed = claims.filter(row => row.status === 'COMPLETED');
      const expected = provider === 'dev'
        ? { points: 40, rewards: ['AD_REWARD:20:20', 'AD_REWARD:20:40'], completed: 2, rejected: 0 }
        : { points: 0, rewards: [], completed: 0, rejected: 0 };
      if (pointsOf(entitled.id) !== expected.points || JSON.stringify(rewards) !== JSON.stringify(expected.rewards)
        || completed.length !== expected.completed || completed.some(row => row.reward_transaction_id === null)
        || claims.filter(row => row.status === 'REJECTED').length !== expected.rejected) {
        throw new Error(`Ad rewards were not granted exactly as the ${provider} verifier requires.`);
      }
      if (pointsOf(unentitled.id) !== 0 || ledger.some(row => row.wallet_user_id === unentitled.id)
        || claims.some(row => row.user_id === unentitled.id)) {
        throw new Error('Ad reward requests changed the other fixture user.');
      }
    },
    async cleanup() {
      const errors = [];
      for (const uuid of offerUuids) {
        try {
          await db.execute(
            'DELETE claim FROM ad_reward_claims claim JOIN ad_reward_offers offer ON offer.id = claim.ad_reward_offer_id WHERE offer.uuid = ?',
            [uuid]);
          await db.execute('DELETE FROM ad_reward_offers WHERE uuid = ?', [uuid]);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Could not clean every owned ad reward fixture.');
    },
  };
}
