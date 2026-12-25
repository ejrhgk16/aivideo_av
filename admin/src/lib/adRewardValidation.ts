/** Ad reward offer edit rules, shared by the form (input bounds) and the server action. */

/**
 * The DB only requires > 0 (chk_ad_reward_offers_*_positive). The upper bounds keep typos out: reward_points must
 * also match the AdMob ad unit's reward amount, and daily_limit is a SMALLINT.
 */
export const AD_REWARD_LIMITS = {
  rewardPoints: { min: 1, max: 10_000, label: "보상 포인트" },
  dailyLimit: { min: 1, max: 100, label: "하루 횟수" },
} as const;

/** Each offer is paid through its own AdMob rewarded ad unit per platform (ad_unit_id_android / ad_unit_id_ios). */
export const AD_UNIT_FIELDS = {
  adUnitIdAndroid: { label: "Android 광고 단위", platform: "Android" },
  adUnitIdIos: { label: "iOS 광고 단위", platform: "iOS" },
} as const;

/** ad_unit_id_* is VARCHAR(100). */
export const AD_UNIT_MAX_LENGTH = 100;

/**
 * A rewarded ad unit id (`ca-app-pub-<publisher>/<unit>`). The backend keys SSV callbacks on the part after `/`, and
 * an app id (`ca-app-pub-…~…`) never matches a callback (back/src/economy/adRewardVerifier.ts), so it is refused.
 */
const AD_UNIT_PATTERN = /^ca-app-pub-\d+\/\d+$/;

export type AdRewardOfferField = keyof typeof AD_REWARD_LIMITS;
export type AdUnitField = keyof typeof AD_UNIT_FIELDS;
export type AdRewardOfferErrors = Partial<Record<AdRewardOfferField | AdUnitField, string>>;
/** Form values: numbers stay strings until the server parses them. An empty ad unit is saved as NULL. */
export type AdRewardOfferInput = {
  rewardPoints: string;
  dailyLimit: string;
  isActive: boolean;
  adUnitIdAndroid: string;
  adUnitIdIos: string;
};
export type AdRewardOfferValues = {
  rewardPoints: number;
  dailyLimit: number;
  isActive: boolean;
  adUnitIdAndroid: string | null;
  adUnitIdIos: string | null;
};

function readInteger(value: unknown, field: AdRewardOfferField): number | string {
  const { min, max, label } = AD_REWARD_LIMITS[field];
  const text = typeof value === "string" ? value.trim() : "";
  const number = /^\d+$/.test(text) ? Number(text) : NaN;
  return Number.isInteger(number) && number >= min && number <= max
    ? number
    : `${label}는 ${min}~${max.toLocaleString("ko-KR")} 사이 정수로 입력해 주세요.`;
}

/** Empty (or missing) means no unit for that platform. Returns `{ error }` for a value that cannot be a rewarded unit. */
export function readAdUnitId(value: unknown, field: AdUnitField): { value: string | null } | { error: string } {
  if (value !== undefined && value !== null && typeof value !== "string") {
    return { error: `${AD_UNIT_FIELDS[field].label}를 다시 입력해 주세요.` };
  }
  const text = (value ?? "").trim();
  if (!text) return { value: null };
  const { label } = AD_UNIT_FIELDS[field];
  if (text.length > AD_UNIT_MAX_LENGTH) return { error: `${label}는 ${AD_UNIT_MAX_LENGTH}자 이하로 입력해 주세요.` };
  if (text.includes("~")) return { error: `${label}에 앱 ID(ca-app-pub-…~…)가 아니라 보상형 광고 단위 ID(ca-app-pub-…/…)를 넣어 주세요.` };
  if (!AD_UNIT_PATTERN.test(text)) return { error: `${label}는 ca-app-pub-숫자/숫자 형식이에요.` };
  return { value: text };
}

/** True when the offer is active but a platform has no unit: that platform's app does not show it. */
export function missingAdUnitPlatforms(values: Pick<AdRewardOfferInput, "isActive" | AdUnitField>): string[] {
  if (!values.isActive) return [];
  return (Object.keys(AD_UNIT_FIELDS) as AdUnitField[])
    .filter((field) => !values[field].trim())
    .map((field) => AD_UNIT_FIELDS[field].platform);
}

/** Server actions receive untrusted values, so every field is checked again here. */
export function readAdRewardOfferInput(raw: unknown): { values: AdRewardOfferValues } | { errors: AdRewardOfferErrors } {
  const input = (raw ?? {}) as Partial<Record<keyof AdRewardOfferInput, unknown>>;
  const rewardPoints = readInteger(input.rewardPoints, "rewardPoints");
  const dailyLimit = readInteger(input.dailyLimit, "dailyLimit");
  const adUnitIdAndroid = readAdUnitId(input.adUnitIdAndroid, "adUnitIdAndroid");
  const adUnitIdIos = readAdUnitId(input.adUnitIdIos, "adUnitIdIos");
  const errors: AdRewardOfferErrors = {};
  if (typeof rewardPoints === "string") errors.rewardPoints = rewardPoints;
  if (typeof dailyLimit === "string") errors.dailyLimit = dailyLimit;
  if ("error" in adUnitIdAndroid) errors.adUnitIdAndroid = adUnitIdAndroid.error;
  if ("error" in adUnitIdIos) errors.adUnitIdIos = adUnitIdIos.error;
  if (typeof rewardPoints === "string" || typeof dailyLimit === "string" || "error" in adUnitIdAndroid || "error" in adUnitIdIos) {
    return { errors };
  }
  return {
    values: {
      rewardPoints,
      dailyLimit,
      isActive: input.isActive === true,
      adUnitIdAndroid: adUnitIdAndroid.value,
      adUnitIdIos: adUnitIdIos.value,
    },
  };
}
