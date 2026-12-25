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
  RewardedAdEventType: { LOADED: 'loaded', EARNED_REWARD: 'earned' },
  AdEventType: { OPENED: 'opened', CLOSED: 'closed', ERROR: 'error' },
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

  const offerUnits = { ios: 'ca-app-pub-9999999999999999/1010101010', android: 'ca-app-pub-9999999999999999/2020202020' };

  it.each([
    ['ios', 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS', offerUnits.ios],
    ['android', 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID', offerUnits.android],
  ] as const)('requests the reward\'s own %s ad unit instead of the configured one', async (os, key, expected) => {
    process.env[key] = 'ca-app-pub-1111111111111111/2222222222';
    const result = player(os);
    mockCreateForAdRequest.mockImplementation(() => {
      throw new Error('stop after the request');
    });
    if (result?.kind !== 'sdk') throw new Error('expected the SDK player');
    await expect(result.show({ userId: 'u', customData: 'c' }, undefined, offerUnits)).rejects.toThrow('stop after the request');
    expect(mockCreateForAdRequest).toHaveBeenCalledWith(expected, { serverSideVerificationOptions: { userId: 'u', customData: 'c' } });
  });

  it.each([
    ['null', { ios: null, android: offerUnits.android }],
    ['blank', { ios: '  ', android: offerUnits.android }],
    ['missing', null],
  ] as const)('falls back to the configured unit when the reward has a %s unit for this platform', async (_name, adUnitIds) => {
    process.env.EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS = 'ca-app-pub-1111111111111111/2222222222';
    const result = player('ios');
    mockCreateForAdRequest.mockImplementation(() => {
      throw new Error('stop after the request');
    });
    if (result?.kind !== 'sdk') throw new Error('expected the SDK player');
    await expect(result.show({ userId: 'u', customData: 'c' }, undefined, adUnitIds)).rejects.toThrow('stop after the request');
    expect(mockCreateForAdRequest).toHaveBeenCalledWith('ca-app-pub-1111111111111111/2222222222', expect.anything());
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

describe('native rewarded ad lifecycle', () => {
  const ssv = { userId: 'user', customData: 'claim' };
  let listeners: Map<string, (error?: Error) => void>;
  let show: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    globals.__DEV__ = true;
    listeners = new Map();
    show = jest.fn().mockResolvedValue(undefined);
    mockCreateForAdRequest.mockReturnValue({
      show, load: jest.fn(),
      addAdEventListener(event: string, handler: (error?: Error) => void) {
        listeners.set(event, handler);
        return () => listeners.delete(event);
      },
    });
  });
  afterEach(() => jest.useRealTimers());

  function start(signal?: AbortSignal) {
    const sdk = player('ios');
    if (sdk?.kind !== 'sdk') throw new Error('expected the SDK player');
    return sdk.show(ssv, signal);
  }

  test('rejects a failed show promise and removes every listener', async () => {
    show.mockRejectedValue(new Error('failed to show'));
    const result = start();
    await jest.advanceTimersByTimeAsync(0);
    listeners.get('loaded')!();
    await expect(result).rejects.toThrow('failed to show');
    expect(listeners.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test.each(['load', 'show'])('times out a stalled %s after 20s and releases its listeners', async (stage) => {
    const result = start();
    const rejected = expect(result).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(5_000);
    if (stage === 'show') listeners.get('loaded')!();
    await jest.advanceTimersByTimeAsync(stage === 'show' ? 19_999 : 14_999);
    expect(listeners.size).toBe(5);
    await jest.advanceTimersByTimeAsync(1);
    await rejected;
    expect(listeners.size).toBe(0);
  });

  test('a 35s fullscreen ad can finish normally', async () => {
    const result = start();
    await jest.advanceTimersByTimeAsync(0);
    listeners.get('loaded')!();
    await jest.advanceTimersByTimeAsync(0);
    listeners.get('opened')!();
    await jest.advanceTimersByTimeAsync(35_000);
    listeners.get('earned')!();
    listeners.get('closed')!();
    await expect(result).resolves.toBe('earned');
    expect(listeners.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('an opened ad that never emits close eventually releases its listeners', async () => {
    const result = start();
    const rejected = expect(result).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(0);
    listeners.get('loaded')!();
    listeners.get('opened')!();
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    await rejected;
    expect(listeners.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('cancelling before display removes all listeners and prevents a late show', async () => {
    const controller = new AbortController();
    const result = start(controller.signal);
    await jest.advanceTimersByTimeAsync(0);
    listeners.get('loaded')!();
    controller.abort();
    await expect(result).resolves.toBe('dismissed');
    expect(show).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
