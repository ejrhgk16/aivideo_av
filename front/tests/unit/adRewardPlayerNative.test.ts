import type { AdRewardPlayer } from '@/features/economy/adRewardPlayer';

const TEST_UNIT = 'ca-app-pub-3940256099942544/1712485313';
const mockCreateForAdRequest = jest.fn();

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'standalone' },
  ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' },
}));
jest.mock('react-native-google-mobile-ads', () => ({
  __esModule: true,
  default: () => ({ initialize: jest.fn(async () => []) }),
  TestIds: { REWARDED: 'ca-app-pub-3940256099942544/1712485313' },
  RewardedAd: { createForAdRequest: (...args: unknown[]) => mockCreateForAdRequest(...args) },
  RewardedAdEventType: {},
  AdEventType: {},
}));

const globals = globalThis as unknown as { __DEV__: boolean };
const originalDev = globals.__DEV__;
const envKeys = ['EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS', 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID'] as const;

/** Loads the native player fresh on the given platform, because it caches its decision for the app's lifetime. */
function player(os: 'ios' | 'android'): AdRewardPlayer | null {
  let result: AdRewardPlayer | null = null;
  jest.isolateModules(() => {
    const { Platform } = require('react-native') as typeof import('react-native');
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
    result = (require('@/features/economy/adRewardPlayer.native') as typeof import('@/features/economy/adRewardPlayer.native'))
      .getAdRewardPlayer();
  });
  return result;
}

afterEach(() => {
  globals.__DEV__ = originalDev;
  for (const key of envKeys) delete process.env[key];
});

describe('native ad reward player in a production build (__DEV__ false)', () => {
  beforeEach(() => {
    globals.__DEV__ = false;
  });

  it.each([
    ['ios', 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS', 'ca-app-pub-1111111111111111/2222222222'],
    ['android', 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID', 'ca-app-pub-1111111111111111/3333333333'],
  ] as const)('uses the Google Mobile Ads SDK with the configured %s ad unit', async (os, key, unitId) => {
    process.env[key] = unitId;
    const result = player(os);
    expect(result?.kind).toBe('sdk');

    mockCreateForAdRequest.mockImplementation(() => {
      throw new Error('stop after the request');
    });
    if (result?.kind !== 'sdk') throw new Error('expected the SDK player');
    await expect(result.show({ userId: 'u', customData: 'c' })).rejects.toThrow('stop after the request');
    expect(mockCreateForAdRequest).toHaveBeenCalledWith(unitId, { serverSideVerificationOptions: { userId: 'u', customData: 'c' } });
  });

  it('shows no ads without an ad unit id, never the Google test unit', () => {
    process.env.EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS = 'ca-app-pub-1111111111111111/2222222222';
    expect(player('android')).toBeNull();
  });
});

describe('native ad reward player in a development build', () => {
  it('falls back to the Google test ad unit', async () => {
    globals.__DEV__ = true;
    const result = player('ios');
    expect(result?.kind).toBe('sdk');
    mockCreateForAdRequest.mockImplementation(() => {
      throw new Error('stop');
    });
    if (result?.kind !== 'sdk') throw new Error('expected the SDK player');
    await expect(result.show({ userId: 'u', customData: 'c' })).rejects.toThrow('stop');
    expect(mockCreateForAdRequest).toHaveBeenCalledWith(TEST_UNIT, expect.anything());
  });
});
