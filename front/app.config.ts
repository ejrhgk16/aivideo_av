import type { ConfigContext, ExpoConfig } from 'expo/config';

// Google's sample AdMob app ids: they only serve test ads, so release builds must set the real ids.
const GOOGLE_TEST_PUBLISHER = 'ca-app-pub-3940256099942544';
const SAMPLE_ADMOB_APP_IDS = {
  android: 'ca-app-pub-3940256099942544~3347511713',
  ios: 'ca-app-pub-3940256099942544~1458002511',
};

/** AdMob app ids (`ca-app-pub-…~…`) come from env so release builds use the console values without editing app.json. */
export function admobAppId(platform: 'android' | 'ios', env: NodeJS.ProcessEnv = process.env): string {
  const name = platform === 'ios' ? 'ADMOB_IOS_APP_ID' : 'ADMOB_ANDROID_APP_ID';
  const value = env[name]?.trim();
  if (value) {
    if (!/^ca-app-pub-\d+~\d+$/.test(value)) {
      throw new Error(`${name} must be an AdMob app id (ca-app-pub-…~…), not an ad unit id (ca-app-pub-…/…).`);
    }
    return value;
  }
  // A real ad unit never serves under the sample app id, so that combination is a configuration mistake.
  const unitName = platform === 'ios' ? 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_IOS' : 'EXPO_PUBLIC_ADMOB_REWARDED_UNIT_ID_ANDROID';
  const unit = env[unitName]?.trim();
  if (unit && !unit.startsWith(`${GOOGLE_TEST_PUBLISHER}/`)) throw new Error(`${unitName} is set, so ${name} must be set too.`);
  return SAMPLE_ADMOB_APP_IDS[platform];
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  plugins: [
    ...(config.plugins ?? []),
    ['react-native-google-mobile-ads', { androidAppId: admobAppId('android'), iosAppId: admobAppId('ios') }],
  ],
});
