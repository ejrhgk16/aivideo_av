"use server";

import { refresh } from "next/cache";

import { requireOperator } from "@/lib/auth";
import { grantGuardianConsent } from "@/lib/guardianConsents";
import { readGuardianConsentGrant, type GuardianConsentErrors } from "@/lib/guardianConsentValidation";

export type GrantedGuardianConsent = { errors?: GuardianConsentErrors; message?: string; granted?: boolean };

const FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

/** Records GRANTED for one consumer account, as the signed-in operator, with the evidence note. */
export async function grantConsent(rawInput: unknown): Promise<GrantedGuardianConsent> {
  const operator = await requireOperator();
  const input = readGuardianConsentGrant(rawInput);
  if ("errors" in input) return { errors: input.errors };
  try {
    const result = await grantGuardianConsent(input.values.userUuid, input.values.evidenceNote, operator.uuid);
    if (result.error) return { message: result.error };
    refresh();
    return { granted: true };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}
