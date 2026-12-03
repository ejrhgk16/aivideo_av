"use server";

import { refresh } from "next/cache";

import { updateAdRewardOffer } from "@/lib/adRewards";
import { readAdRewardOfferInput, type AdRewardOfferErrors } from "@/lib/adRewardValidation";
import { requireOperator } from "@/lib/auth";

export type SavedAdRewardOffer = { errors?: AdRewardOfferErrors; message?: string; saved?: boolean };

const FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

/** Saves one offer's reward points, daily limit, and active flag. code cannot change. */
export async function saveAdRewardOffer(offerUuid: unknown, rawInput: unknown): Promise<SavedAdRewardOffer> {
  const operator = await requireOperator();
  if (typeof offerUuid !== "string") return { message: FAILED };
  const input = readAdRewardOfferInput(rawInput);
  if ("errors" in input) return { errors: input.errors };
  try {
    const result = await updateAdRewardOffer(offerUuid, input.values, operator.uuid);
    if (result.error) return { message: result.error };
    if (!result.changed) return { message: "바뀐 값이 없어요." };
    refresh();
    return { saved: true };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}
