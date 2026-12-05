/**
 * Guardian consent rules the admin screen shares with its tests: who needs consent, how a birth date turns into an
 * age, and what the operator must type to record a decision. The DB side lives in `guardianConsents.ts`.
 *
 * The paid-feature gate itself is the backend's (`back/src/identity/guardianConsent.ts`); this copy only labels rows
 * on the admin screen, so the numbers here must stay the same as there.
 */

/** 만 14세 미만은 보호자 동의(GRANTED) 전까지 포인트 구매·광고 보상을 쓸 수 없다. */
export const GUARDIAN_CONSENT_AGE = 14;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const GUARDIAN_CONSENT_STATUSES = ["NONE", "PENDING", "GRANTED"] as const;
export type GuardianConsentStatus = (typeof GUARDIAN_CONSENT_STATUSES)[number];

/** Statuses a consent can be confirmed from. GRANTED is never a starting point. */
export const CONFIRMABLE_STATUSES = ["NONE", "PENDING"] as const;
export type ConfirmableStatus = (typeof CONFIRMABLE_STATUSES)[number];

export const GUARDIAN_CONSENT_STATUS_LABELS: Record<GuardianConsentStatus, string> = {
  NONE: "요청 없음",
  PENDING: "보호자 확인 대기",
  GRANTED: "동의 완료",
};

export function guardianConsentStatusLabel(status: string): string {
  return (GUARDIAN_CONSENT_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/** guardian_consent_changes.evidence_note is VARCHAR(500); the README asks for 1~500 characters. */
export const GUARDIAN_EVIDENCE_MAX_LENGTH = 500;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dateParts(value: string | Date): [number, number, number] {
  const text = typeof value === "string" ? value : value.toISOString().slice(0, 10);
  const [year, month, day] = text.slice(0, 10).split("-").map(Number);
  return [year, month, day];
}

/** 만 나이 in KST, the same rule the backend and onboarding use. */
export function koreanAge(birthDate: string | Date, now = new Date()): number {
  const [year, month, day] = dateParts(birthDate);
  const kst = new Date(now.getTime() + KST_OFFSET_MS);
  const todayMonth = kst.getUTCMonth() + 1;
  const todayDay = kst.getUTCDate();
  const beforeBirthday = todayMonth < month || (todayMonth === month && todayDay < day);
  return kst.getUTCFullYear() - year - (beforeBirthday ? 1 : 0);
}

/** Age is derived from birth_date on every check, so a user turns 14 without any write. */
export function isUnderConsentAge(birthDate: string | Date | null, now = new Date()): boolean {
  return birthDate !== null && koreanAge(birthDate, now) < GUARDIAN_CONSENT_AGE;
}

export type GrantConsentInput = {
  /** users.uuid of the member whose consent is being recorded. */
  userUuid: string;
  /** The status the operator saw on screen; it becomes `previous_status` in the log. */
  previousStatus: ConfirmableStatus;
  /** Who checked the guardian, how, and what was seen. Stored for 1~500 characters. */
  evidenceNote: string;
};

export type GrantConsentErrors = Partial<Record<keyof GrantConsentInput, string>>;

const UUID_ERROR = "회원을 확인하지 못했어요. 목록을 새로 고친 뒤 다시 시도해 주세요.";
const STATUS_ERROR = "화면에 보였던 동의 상태를 확인하지 못했어요. 목록을 새로 고쳐 다시 시도해 주세요.";

/** Server actions receive untrusted values, so the form's fields are checked again here. */
export function readGrantConsentInput(raw: unknown): { values: GrantConsentInput } | { errors: GrantConsentErrors } {
  const input = (raw ?? {}) as Partial<Record<keyof GrantConsentInput, unknown>>;
  const errors: GrantConsentErrors = {};
  const userUuid = typeof input.userUuid === "string" ? input.userUuid.trim() : "";
  if (!UUID_PATTERN.test(userUuid)) errors.userUuid = UUID_ERROR;
  const previousStatus = typeof input.previousStatus === "string" ? input.previousStatus.trim() : "";
  if (!(CONFIRMABLE_STATUSES as readonly string[]).includes(previousStatus)) errors.previousStatus = STATUS_ERROR;
  const evidenceNote = typeof input.evidenceNote === "string" ? input.evidenceNote.trim() : "";
  if (!evidenceNote) {
    errors.evidenceNote = "증빙 메모를 적어 주세요. 누가·어떻게 보호자 확인을 했는지 남겨야 해요.";
  } else if (evidenceNote.length > GUARDIAN_EVIDENCE_MAX_LENGTH) {
    errors.evidenceNote = `증빙 메모는 ${GUARDIAN_EVIDENCE_MAX_LENGTH}자까지 쓸 수 있어요(지금 ${evidenceNote.length}자).`;
  }
  if (Object.keys(errors).length) return { errors };
  return { values: { userUuid, previousStatus: previousStatus as ConfirmableStatus, evidenceNote } };
}

/** Asked before the click that writes: the decision cannot be undone from the screen. */
export function grantConsentConfirmMessage(memberName: string): string {
  return [
    `${memberName} 님을 보호자 동의 완료(GRANTED)로 바꿀까요?`,
    "이 처리는 되돌릴 수 없고, 처리자·시각·이전 상태·증빙 메모가 guardian_consent_changes에 남아요.",
  ].join("\n\n");
}
