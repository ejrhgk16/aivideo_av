import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from 'node:crypto';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { isDevelopment } from '../common/runtimeEnv.js';
import {
  AdRewardSsvInvalidSignatureException,
  AdRewardSsvRejectedException,
} from '../common/error/error.customExceptions.js';

export type AdRewardProvider = 'admob' | 'dev';

/**
 * Decides who may confirm that an ad was watched.
 * - `dev`: the client `complete` call grants immediately (NODE_ENV=development only).
 * - `admob`: only a signed AdMob SSV callback grants; the client `complete` call only reads the result.
 */
export interface AdRewardVerifier {
  readonly provider: AdRewardProvider;
  readonly clientCompletionGrants: boolean;
}

export const AD_REWARD_VERIFIER = Symbol('AD_REWARD_VERIFIER');

export class DevAdRewardVerifier implements AdRewardVerifier {
  readonly provider = 'dev' as const;
  readonly clientCompletionGrants = true;
}

/** `AD_REWARD_PROVIDER` defaults to `dev` only in development and `admob` everywhere else. */
export function resolveAdRewardProvider(
  env: NodeJS.ProcessEnv = process.env,
): AdRewardProvider {
  const configured =
    env.AD_REWARD_PROVIDER?.trim() || (isDevelopment(env) ? 'dev' : 'admob');
  if (configured !== 'admob' && configured !== 'dev') {
    throw new Error('AD_REWARD_PROVIDER must be admob or dev.');
  }
  if (configured === 'dev' && !isDevelopment(env)) {
    throw new Error(
      'AD_REWARD_PROVIDER=dev is only allowed with NODE_ENV=development.',
    );
  }
  return configured;
}

/**
 * Accepts full ids (`ca-app-pub-123/456`) or the numeric part that AdMob sends as `ad_unit`. An app id
 * (`ca-app-pub-123~456`) never matches an SSV callback, so it fails startup instead of rejecting every reward.
 */
export function parseAdUnitIds(value: string | undefined): Set<string> {
  const items = (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  if (items.some((item) => item.includes('~'))) {
    throw new Error('ADMOB_REWARDED_AD_UNIT_IDS takes rewarded ad unit ids (ca-app-pub-…/…), not app ids (ca-app-pub-…~…).');
  }
  return new Set(items.map((item) => item.slice(item.lastIndexOf('/') + 1)));
}

/** Sent to the ad SDK as `user_id` so SSV callbacks do not carry the raw account UUID. */
export function hashAdRewardUserId(userUuid: string): string {
  return createHash('sha256').update(`ad-reward:${userUuid}`).digest('hex');
}

export interface AdMobKeySource {
  /** Returns null when the key id is unknown after the source has been refreshed. */
  getKey(keyId: string): Promise<KeyObject | null>;
}

export const ADMOB_KEY_SOURCE = Symbol('ADMOB_KEY_SOURCE');
export const ADMOB_VERIFIER_KEYS_URL =
  'https://www.gstatic.com/admob/reward/verifier-keys.json';
const KEY_CACHE_MS = 24 * 60 * 60 * 1000;
const MIN_REFRESH_INTERVAL_MS = 60 * 1000;

type VerifierKeysResponse = {
  keys?: Array<{ keyId?: number | string; pem?: string }>;
};

/** Google's published SSV keys, cached for a day and refetched (at most once a minute) for unknown ids. */
export class HttpAdMobKeySource implements AdMobKeySource {
  private readonly logger = new Logger(HttpAdMobKeySource.name);
  private keys = new Map<string, KeyObject>();
  private fetchedAt = 0;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly fetchJson: () => Promise<unknown> = async () => {
      const response = await fetch(ADMOB_VERIFIER_KEYS_URL, {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok)
        throw new Error(`AdMob verifier keys HTTP ${response.status}`);
      return response.json();
    },
    private readonly now: () => number = Date.now,
  ) {}

  async getKey(keyId: string): Promise<KeyObject | null> {
    const stale = this.now() - this.fetchedAt > KEY_CACHE_MS;
    const canRefresh = this.now() - this.fetchedAt > MIN_REFRESH_INTERVAL_MS;
    if (stale || (!this.keys.has(keyId) && canRefresh)) await this.refresh();
    return this.keys.get(keyId) ?? null;
  }

  private refresh(): Promise<void> {
    this.inFlight ??= (async () => {
      try {
        const body = (await this.fetchJson()) as VerifierKeysResponse;
        const keys = new Map<string, KeyObject>();
        for (const key of body.keys ?? []) {
          if (key.keyId !== undefined && key.pem)
            keys.set(String(key.keyId), createPublicKey(key.pem));
        }
        if (keys.size === 0)
          throw new Error('AdMob verifier keys response has no keys');
        this.keys = keys;
        this.fetchedAt = this.now();
      } catch (error) {
        this.logger.error(
          `Could not load AdMob verifier keys: ${(error as Error).message}`,
        );
        if (this.keys.size === 0) throw new ServiceUnavailableException();
        // Keep the cached keys and retry in a minute instead of on every callback.
        this.fetchedAt = this.now() - KEY_CACHE_MS + MIN_REFRESH_INTERVAL_MS;
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }
}

export type AdMobRewardEvent = {
  /** `custom_data`; null for the AdMob console "verify URL" test request. */
  claimUuid: string | null;
  userIdHash: string | null;
  adUnit: string;
  rewardAmount: number;
  transactionId: string;
};

/**
 * AdMob server-side verification (https://developers.google.com/admob/android/ssv):
 * the signed message is the raw query string before `&signature=`; `signature` is web-safe base64
 * of a DER ECDSA P-256/SHA-256 signature made with the key named by `key_id`.
 */
export class AdMobSsvVerifier implements AdRewardVerifier {
  readonly provider = 'admob' as const;
  readonly clientCompletionGrants = false;

  constructor(
    private readonly keySource: AdMobKeySource,
    private readonly allowedAdUnits: Set<string>,
  ) {}

  async verifyCallback(rawQuery: string): Promise<AdMobRewardEvent> {
    const signatureIndex = rawQuery.indexOf('&signature=');
    if (signatureIndex < 0) throw new AdRewardSsvInvalidSignatureException();
    const message = rawQuery.slice(0, signatureIndex);
    const signed = new URLSearchParams(rawQuery.slice(signatureIndex + 1));
    // Only `signature` and `key_id` may follow the signed part; nothing unsigned can be added.
    if (
      [...signed.keys()].some((key) => key !== 'signature' && key !== 'key_id')
    ) {
      throw new AdRewardSsvInvalidSignatureException();
    }
    const signature = signed.get('signature');
    const keyId = signed.get('key_id');
    if (!signature || !keyId || !/^[A-Za-z0-9_-]+={0,2}$/.test(signature)) {
      throw new AdRewardSsvInvalidSignatureException();
    }
    const key = await this.keySource.getKey(keyId);
    if (!key) throw new AdRewardSsvInvalidSignatureException();
    let valid = false;
    try {
      valid = verify(
        'sha256',
        Buffer.from(message, 'utf8'),
        { key, dsaEncoding: 'der' },
        Buffer.from(signature, 'base64url'),
      );
    } catch {
      valid = false;
    }
    if (!valid) throw new AdRewardSsvInvalidSignatureException();

    const params = new URLSearchParams(message);
    const transactionId = params.get('transaction_id');
    const adUnit = params.get('ad_unit');
    const rewardAmount = Number(params.get('reward_amount'));
    if (!transactionId || !adUnit || !Number.isInteger(rewardAmount)) {
      throw new AdRewardSsvRejectedException('missing_fields');
    }
    const claimUuid = params.get('custom_data') || null;
    // The console test request has no custom_data; it is acknowledged without an ad unit check.
    if (claimUuid !== null && !this.allowedAdUnits.has(adUnit)) {
      throw new AdRewardSsvRejectedException('ad_unit_not_allowed');
    }
    return {
      claimUuid,
      userIdHash: params.get('user_id') || null,
      adUnit,
      rewardAmount,
      transactionId,
    };
  }
}
