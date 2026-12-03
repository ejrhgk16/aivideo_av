/** Ad reward offer edit rules, shared by the form (input bounds) and the server action. */

/**
 * The DB only requires > 0 (chk_ad_reward_offers_*_positive). The upper bounds keep typos out: reward_points must
 * also match the AdMob ad unit's reward amount, and daily_limit is a SMALLINT.
 */
export const AD_REWARD_LIMITS = {
  rewardPoints: { min: 1, max: 10_000, label: "보상 포인트" },
  dailyLimit: { min: 1, max: 100, label: "하루 횟수" },
} as const;

export type AdRewardOfferField = keyof typeof AD_REWARD_LIMITS;
export type AdRewardOfferErrors = Partial<Record<AdRewardOfferField, string>>;
/** Form values: numbers stay strings until the server parses them. */
export type AdRewardOfferInput = { rewardPoints: string; dailyLimit: string; isActive: boolean };
export type AdRewardOfferValues = { rewardPoints: number; dailyLimit: number; isActive: boolean };

function readInteger(value: unknown, field: AdRewardOfferField): number | string {
  const { min, max, label } = AD_REWARD_LIMITS[field];
  const text = typeof value === "string" ? value.trim() : "";
  const number = /^\d+$/.test(text) ? Number(text) : NaN;
  return Number.isInteger(number) && number >= min && number <= max
    ? number
    : `${label}는 ${min}~${max.toLocaleString("ko-KR")} 사이 정수로 입력해 주세요.`;
}

/** Server actions receive untrusted values, so every field is checked again here. */
export function readAdRewardOfferInput(raw: unknown): { values: AdRewardOfferValues } | { errors: AdRewardOfferErrors } {
  const input = (raw ?? {}) as Partial<Record<keyof AdRewardOfferInput, unknown>>;
  const rewardPoints = readInteger(input.rewardPoints, "rewardPoints");
  const dailyLimit = readInteger(input.dailyLimit, "dailyLimit");
  const errors: AdRewardOfferErrors = {};
  if (typeof rewardPoints === "string") errors.rewardPoints = rewardPoints;
  if (typeof dailyLimit === "string") errors.dailyLimit = dailyLimit;
  if (typeof rewardPoints === "string" || typeof dailyLimit === "string") return { errors };
  return { values: { rewardPoints, dailyLimit, isActive: input.isActive === true } };
}
