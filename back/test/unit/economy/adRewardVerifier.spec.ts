import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  AdMobSsvVerifier,
  HttpAdMobKeySource,
  hashAdRewardUserId,
  parseAdUnitIds,
  resolveAdRewardProvider,
  type AdMobKeySource,
} from '../../../src/economy/adRewardVerifier.js';
import {
  AdRewardSsvInvalidSignatureException,
  AdRewardSsvRejectedException,
} from '../../../src/common/error/error.customExceptions.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const KEY_ID = '3335741209';
const claimUuid = '5c0d2ef3-fbb4-4b28-a34a-6fe781ac1d61';

function keySource(keys: Record<string, KeyObject> = { [KEY_ID]: publicKey }): AdMobKeySource {
  return { getKey: async (keyId: string) => keys[keyId] ?? null };
}

function signedQuery(message: string, options: { key?: KeyObject; keyId?: string } = {}): string {
  const signature = sign('sha256', Buffer.from(message), { key: options.key ?? privateKey, dsaEncoding: 'der' })
    .toString('base64url');
  return `${message}&signature=${signature}&key_id=${options.keyId ?? KEY_ID}`;
}

const message = [
  'ad_network=5450213213286189855',
  'ad_unit=1234567890',
  `custom_data=${claimUuid}`,
  'reward_amount=20',
  'reward_item=points',
  'timestamp=1765000000000',
  'transaction_id=123456789abcdef',
  `user_id=${hashAdRewardUserId('00000010-0000-4000-8000-000000000001')}`,
].join('&');

function verifier(adUnits = 'ca-app-pub-3940256099942544/1234567890', keys?: Record<string, KeyObject>) {
  return new AdMobSsvVerifier(keySource(keys), parseAdUnitIds(adUnits));
}

describe('AdMobSsvVerifier', () => {
  it('accepts a callback signed with the key named by key_id and returns its fields', async () => {
    await expect(verifier().verifyCallback(signedQuery(message))).resolves.toEqual({
      claimUuid,
      userIdHash: hashAdRewardUserId('00000010-0000-4000-8000-000000000001'),
      adUnit: '1234567890',
      rewardAmount: 20,
      transactionId: '123456789abcdef',
    });
  });

  it('verifies the raw query bytes, so percent-encoded values stay as sent', async () => {
    const encoded = message.replace('reward_item=points', 'reward_item=%ED%8F%AC%EC%9D%B8%ED%8A%B8');
    await expect(verifier().verifyCallback(signedQuery(encoded))).resolves.toMatchObject({ rewardAmount: 20 });
  });

  it('rejects a signature made by another key', async () => {
    await expect(verifier().verifyCallback(signedQuery(message, { key: other.privateKey })))
      .rejects.toBeInstanceOf(AdRewardSsvInvalidSignatureException);
  });

  it('rejects an unknown key_id', async () => {
    await expect(verifier().verifyCallback(signedQuery(message, { keyId: '42' })))
      .rejects.toBeInstanceOf(AdRewardSsvInvalidSignatureException);
  });

  it('rejects a tampered signed parameter', async () => {
    const tampered = signedQuery(message).replace('reward_amount=20', 'reward_amount=99');
    await expect(verifier().verifyCallback(tampered)).rejects.toBeInstanceOf(AdRewardSsvInvalidSignatureException);
  });

  it.each([
    ['missing signature', message],
    ['missing key_id', `${message}&signature=abc`],
    ['unsigned parameter after the signature', `${signedQuery(message)}&reward_amount=99`],
    ['non base64url signature', `${message}&signature=***&key_id=${KEY_ID}`],
    ['garbage signature', `${message}&signature=AAAA&key_id=${KEY_ID}`],
  ])('rejects %s', async (_name, query) => {
    await expect(verifier().verifyCallback(query)).rejects.toBeInstanceOf(AdRewardSsvInvalidSignatureException);
  });

  it('rejects an ad unit outside ADMOB_REWARDED_AD_UNIT_IDS', async () => {
    const error = await verifier('ca-app-pub-1/999').verifyCallback(signedQuery(message)).catch(e => e);
    expect(error).toBeInstanceOf(AdRewardSsvRejectedException);
    expect(error.reason).toBe('ad_unit_not_allowed');
  });

  it('rejects every reward when no ad unit is configured', async () => {
    await expect(verifier('').verifyCallback(signedQuery(message))).rejects.toBeInstanceOf(AdRewardSsvRejectedException);
  });

  it('acknowledges the console test request (no custom_data) without an ad unit match', async () => {
    const test = 'ad_network=5450213213286189855&ad_unit=1234567890&reward_amount=1&reward_item=Reward'
      + '&timestamp=1765000000000&transaction_id=123456789';
    await expect(verifier('').verifyCallback(signedQuery(test))).resolves.toMatchObject({ claimUuid: null });
  });
});

describe('HttpAdMobKeySource', () => {
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  it('caches keys and refetches for an unknown key id at most once a minute', async () => {
    let now = 0;
    const fetchJson = vi.fn().mockResolvedValue({ keys: [{ keyId: Number(KEY_ID), pem, base64: 'x' }] });
    const source = new HttpAdMobKeySource(fetchJson, () => now);
    now = 120_000;
    expect(await source.getKey(KEY_ID)).not.toBeNull();
    expect(await source.getKey(KEY_ID)).not.toBeNull();
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(await source.getKey('42')).toBeNull();
    expect(fetchJson).toHaveBeenCalledTimes(1);
    now += 61_000;
    expect(await source.getKey('42')).toBeNull();
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it('returns 503 when keys cannot be loaded and none are cached', async () => {
    const source = new HttpAdMobKeySource(vi.fn().mockRejectedValue(new Error('offline')), () => 120_000);
    await expect(source.getKey(KEY_ID)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('keeps serving cached keys when a refresh fails', async () => {
    let now = 120_000;
    const fetchJson = vi.fn()
      .mockResolvedValueOnce({ keys: [{ keyId: KEY_ID, pem }] })
      .mockRejectedValueOnce(new Error('offline'));
    const source = new HttpAdMobKeySource(fetchJson, () => now);
    expect(await source.getKey(KEY_ID)).not.toBeNull();
    now += 25 * 60 * 60 * 1000;
    expect(await source.getKey(KEY_ID)).not.toBeNull();
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });
});

describe('ad reward configuration', () => {
  it.each([
    [{ NODE_ENV: 'development' }, 'dev'],
    [{ NODE_ENV: 'production' }, 'admob'],
    [{}, 'admob'],
    [{ NODE_ENV: 'test' }, 'admob'],
    [{ NODE_ENV: 'development', AD_REWARD_PROVIDER: 'admob' }, 'admob'],
  ])('resolves %j to %s', (env, expected) => {
    expect(resolveAdRewardProvider(env as NodeJS.ProcessEnv)).toBe(expected);
  });

  it.each([{ NODE_ENV: 'production', AD_REWARD_PROVIDER: 'dev' }, { AD_REWARD_PROVIDER: 'dev' },
    { NODE_ENV: 'test', AD_REWARD_PROVIDER: 'dev' }])('refuses the dev verifier outside development: %j', (env) => {
    expect(() => resolveAdRewardProvider(env as NodeJS.ProcessEnv)).toThrow(/only allowed/);
  });

  it('refuses unknown providers', () => {
    expect(() => resolveAdRewardProvider({ NODE_ENV: 'development', AD_REWARD_PROVIDER: 'unity' } as NodeJS.ProcessEnv))
      .toThrow(/admob or dev/);
  });

  it('keeps the numeric ad unit part of configured ids', () => {
    expect([...parseAdUnitIds(' ca-app-pub-1/111 , 222,, ')]).toEqual(['111', '222']);
  });

  it('refuses an AdMob app id in the ad unit list', () => {
    expect(() => parseAdUnitIds('ca-app-pub-1/111,ca-app-pub-1~999')).toThrow(/not app ids/);
  });
});
