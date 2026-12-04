"use server";

import { refresh } from "next/cache";

import { grantGuardianConsent } from "@/lib/guardianConsents";
import { readGrantConsentInput, type GrantConsentErrors } from "@/lib/guardianConsentValidation";
import { requireOperator } from "@/lib/auth";

export type GrantConsentResult = { errors?: GrantConsentErrors; message?: string; granted?: boolean };

const FAILED = "동의 완료로 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.";

/**
 * 동의 확인(GRANTED). Operator check → input re-check → one transaction (users UPDATE + guardian_consent_changes
 * INSERT) in `grantGuardianConsent`. The evidence note is required, so every decision has what it was based on.
 */
export async function confirmGuardianConsent(rawInput: unknown): Promise<GrantConsentResult> {
  const operator = await requireOperator();
  const input = readGrantConsentInput(rawInput);
  if ("errors" in input) return { errors: input.errors };
  try {
    const result = await grantGuardianConsent(input.values, operator.uuid);
    if (result.error) return { message: result.error };
    refresh();
    return { granted: true };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}
