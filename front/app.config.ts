import type { ConfigContext, ExpoConfig } from 'expo/config';

// Google's sample AdMob app ids: they only serve test ads, so release builds must set the real ids.
const GOOGLE_TEST_PUBLISHER = 'ca-app-pub-3940256099942544';
const SAMPLE_ADMOB_APP_IDS = {
  android: 'ca-app-pub-3940256099942544~3347511713',
  ios: 'ca-app-pub-3940256099942544~1458002511',
};

// Google and its ad buyers, from https://developers.google.com/admob/ios/3p-skadnetworks (checked 2026-12-23).
// The plugin adds none by default, and iOS cannot attribute ad installs without them.
const SK_AD_NETWORK_ITEMS = [
  'cstr6suwn9.skadnetwork',
  '4fzdc2evr5.skadnetwork',
  '2fnua5tdw4.skadnetwork',
  'ydx93a7ass.skadnetwork',
  'p78axxw29g.skadnetwork',
  'v72qych5uu.skadnetwork',
  'ludvb6z3bs.skadnetwork',
  'cp8zw746q7.skadnetwork',
  '3sh42y64q3.skadnetwork',
  'c6k4g5qg8m.skadnetwork',
  's39g8k73mm.skadnetwork',
  'wg4vff78zm.skadnetwork',
  '3qy4746246.skadnetwork',
  'f38h382jlk.skadnetwork',
  'hs6bdukanm.skadnetwork',
  'mlmmfzh3r3.skadnetwork',
  'v4nxqhlyqp.skadnetwork',
  'wzmmz9fp6w.skadnetwork',
  'su67r6k2v3.skadnetwork',
  'yclnxrl5pm.skadnetwork',
  't38b2kh725.skadnetwork',
  '7ug5zh24hu.skadnetwork',
  'gta9lk7p23.skadnetwork',
  'vutu7akeur.skadnetwork',
  'y5ghdn5j9k.skadnetwork',
  'v9wttpbfk9.skadnetwork',
  'n38lu8286q.skadnetwork',
  '47vhws6wlr.skadnetwork',
  'kbd757ywx3.skadnetwork',
  '9t245vhmpl.skadnetwork',
  'a2p9lx4jpn.skadnetwork',
  '22mmun2rn5.skadnetwork',
  '44jx6755aq.skadnetwork',
  'k674qkevps.skadnetwork',
  '4468km3ulz.skadnetwork',
  '2u9pt9hc89.skadnetwork',
  '8s468mfl3y.skadnetwork',
  'klf5c3l5u5.skadnetwork',
  'ppxm28t8ap.skadnetwork',
  'kbmxgpxpgc.skadnetwork',
  'uw77j35x4d.skadnetwork',
  '578prtvx9j.skadnetwork',
  '4dzt52r2t5.skadnetwork',
  'tl55sbb4fm.skadnetwork',
  'c3frkrj4fj.skadnetwork',
  'e5fvkxwrpn.skadnetwork',
  '8c4e2ghe7u.skadnetwork',
  '3rd42ekr43.skadnetwork',
  '97r2b46745.skadnetwork',
  '3qcr597p9d.skadnetwork',
];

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
    ['react-native-google-mobile-ads', {
      androidAppId: admobAppId('android'),
      iosAppId: admobAppId('ios'),
      skAdNetworkItems: SK_AD_NETWORK_ITEMS,
    }],
  ],
});
