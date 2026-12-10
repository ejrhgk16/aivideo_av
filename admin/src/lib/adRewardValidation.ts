/** Ad reward offer edit rules, shared by the form (input bounds) and the server action. */

/**
 * The DB only requires > 0 (chk_ad_reward_offers_*_positive). The upper bounds keep typos out: reward_points must
 * also match the AdMob ad unit's reward amount, and daily_limit is a SMALLINT.
 */
export const AD_REWARD_LIMITS = {
  rewardPoints: { min: 1, max: 10_000, label: "보상 포인트" },
  dailyLimit: { min: 1, max: 100, label: "하루 횟수" },
} as const;

/** ad_reward_offers.ad_unit_id_android / ad_unit_id_ios are VARCHAR(100). */
export const AD_UNIT_MAX_LENGTH = 100;

/** The two reward units an offer can be paid through. Each platform gets its own unit (AdMob sends the unit). */
export const AD_UNIT_PLATFORMS = {
  adUnitIdAndroid: { column: "ad_unit_id_android", label: "Android 광고 단위" },
  adUnitIdIos: { column: "ad_unit_id_ios", label: "iOS 광고 단위" },
} as const;

/** AdMob rewarded unit id: publisher id (16 digits) and unit id (10 digits), e.g. ca-app-pub-3940256099942544/5224354917. */
const AD_UNIT_PATTERN = /^ca-app-pub-\d{16}\/\d{10}$/;
const AD_UNIT_FORMAT_ERROR = "ca-app-pub-0000000000000000/0000000000 형식의 광고 단위 ID를 입력해 주세요.";
const AD_UNIT_APP_ID_ERROR = "앱 ID(ca-app-pub-…~…)가 아니라 보상형 광고 단위 ID(ca-app-pub-…/…)예요.";
const AD_UNIT_MISSING_ERROR = "광고 단위 값을 확인하지 못했어요. 화면을 새로 고쳐 다시 시도해 주세요.";

export type AdRewardOfferField = keyof typeof AD_REWARD_LIMITS;
export type AdUnitPlatform = keyof typeof AD_UNIT_PLATFORMS;
export type AdRewardOfferErrors = Partial<Record<AdRewardOfferField | AdUnitPlatform, string>>;
/** Form values: numbers stay strings until the server parses them. An empty ad unit means "not linked yet". */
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

/** One ad unit: empty clears the link (NULL), otherwise it must be a rewarded unit id of the stated format. */
function readAdUnitId(value: unknown): { value: string | null } | { error: string } {
  if (typeof value !== "string") return { error: AD_UNIT_MISSING_ERROR };
  const text = value.trim();
  if (!text) return { value: null };
  if (text.includes("~")) return { error: AD_UNIT_APP_ID_ERROR };
  if (text.length > AD_UNIT_MAX_LENGTH || !AD_UNIT_PATTERN.test(text)) return { error: AD_UNIT_FORMAT_ERROR };
  return { value: text };
}

/** Server actions receive untrusted values, so every field is checked again here. */
export function readAdRewardOfferInput(raw: unknown): { values: AdRewardOfferValues } | { errors: AdRewardOfferErrors } {
  const input = (raw ?? {}) as Partial<Record<keyof AdRewardOfferInput, unknown>>;
  const rewardPoints = readInteger(input.rewardPoints, "rewardPoints");
  const dailyLimit = readInteger(input.dailyLimit, "dailyLimit");
  const android = readAdUnitId(input.adUnitIdAndroid);
  const ios = readAdUnitId(input.adUnitIdIos);
  const errors: AdRewardOfferErrors = {};
  if (typeof rewardPoints === "string") errors.rewardPoints = rewardPoints;
  if (typeof dailyLimit === "string") errors.dailyLimit = dailyLimit;
  if ("error" in android) errors.adUnitIdAndroid = android.error;
  if ("error" in ios) errors.adUnitIdIos = ios.error;
  if (Object.keys(errors).length) return { errors };
  return {
    values: {
      rewardPoints: rewardPoints as number,
      dailyLimit: dailyLimit as number,
      isActive: input.isActive === true,
      adUnitIdAndroid: "value" in android ? android.value : null,
      adUnitIdIos: "value" in ios ? ios.value : null,
    },
  };
}

/** With AdMob, an offer without any unit is hidden from the app (`adRewardService.offerHasAdUnitSql`). */
export function hasAdUnit(units: { adUnitIdAndroid?: string | null; adUnitIdIos?: string | null }): boolean {
  return !!units.adUnitIdAndroid?.trim() || !!units.adUnitIdIos?.trim();
}

/**
 * Shown in red next to an offer: an active offer without a unit looks listed here but never reaches the app, so a
 * reward could be promised nowhere. Returns null when the offer is fine (or inactive).
 */
export function adUnitWarning(
  isActive: boolean,
  units: { adUnitIdAndroid?: string | null; adUnitIdIos?: string | null },
): string | null {
  if (!isActive || hasAdUnit(units)) return null;
  return "활성인데 광고 단위가 없어요. AdMob에서는 이 상품이 보상형 광고로 나오지 않고 앱에도 노출되지 않아요. 광고 단위를 넣거나 활성을 꺼 주세요.";
}

/** AdMob pays the amount set on the ad unit, so reward_points must equal it or the backend refuses the grant. */
export function rewardPointsConfirmMessage(nextPoints: string): string {
  return [
    `보상 포인트를 ${nextPoints}P로 바꿀까요?`,
    "AdMob 광고 단위에 설정한 보상 금액과 같아야 지급돼요. AdMob 콘솔에서도 같은 값으로 바꿨는지 확인해 주세요.",
  ].join("\n\n");
}
