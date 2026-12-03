import { admobAppId } from '../../app.config';

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

describe('AdMob app ids in the Expo config', () => {
  it('uses the configured app ids', () => {
    const values = env({ ADMOB_ANDROID_APP_ID: 'ca-app-pub-1111111111111111~2222222222', ADMOB_IOS_APP_ID: ' ca-app-pub-1111111111111111~3333333333 ' });
    expect(admobAppId('android', values)).toBe('ca-app-pub-1111111111111111~2222222222');
    expect(admobAppId('ios', values)).toBe('ca-app-pub-1111111111111111~3333333333');
  });

  it('falls back to the Google sample app ids for development', () => {
    expect(admobAppId('android', env({}))).toBe('ca-app-pub-3940256099942544~3347511713');
    expect(admobAppId('ios', env({ EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS: 'ca-app-pub-3940256099942544/1712485313' })))
      .toBe('ca-app-pub-3940256099942544~1458002511');
  });

  it('refuses an ad unit id in place of an app id', () => {
    expect(() => admobAppId('ios', env({ ADMOB_IOS_APP_ID: 'ca-app-pub-1111111111111111/3333333333' }))).toThrow(/not an ad unit id/);
  });

  it('refuses a real ad unit with the sample app id', () => {
    expect(() => admobAppId('android', env({ EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID: 'ca-app-pub-1111111111111111/2222222222' })))
      .toThrow(/ADMOB_ANDROID_APP_ID must be set/);
  });
});
