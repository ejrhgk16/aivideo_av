/** Guardian consent grant rules, shared by the form and the server action. */

/** guardian_consent_changes.evidence_note is VARCHAR(500) NOT NULL. */
export const EVIDENCE_NOTE_MAX_LENGTH = 500;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GuardianConsentErrors = Partial<Record<"userUuid" | "evidenceNote", string>>;

/** users.uuid is CHAR(36). Anything else cannot match, so it is refused before a query. */
export function readUserUuid(value: unknown): { value: string } | { error: string } {
  const text = typeof value === "string" ? value.trim() : "";
  return UUID_PATTERN.test(text) ? { value: text.toLowerCase() } : { error: "사용자 UUID 형식(8-4-4-4-12)으로 입력해 주세요." };
}

/** What the grant was based on (e.g. how the guardian was verified). Required, 1–500 characters after trimming. */
export function readEvidenceNote(value: unknown): { value: string } | { error: string } {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return { error: "증빙 메모를 입력해 주세요. 어떤 확인 절차로 승인하는지 남겨야 해요." };
  if (text.length > EVIDENCE_NOTE_MAX_LENGTH) return { error: `증빙 메모는 ${EVIDENCE_NOTE_MAX_LENGTH}자 이하로 입력해 주세요.` };
  return { value: text };
}

/** Server actions receive untrusted values, so both fields are checked again here. */
export function readGuardianConsentGrant(
  raw: unknown,
): { values: { userUuid: string; evidenceNote: string } } | { errors: GuardianConsentErrors } {
  const input = (raw ?? {}) as Partial<Record<"userUuid" | "evidenceNote", unknown>>;
  const userUuid = readUserUuid(input.userUuid);
  const evidenceNote = readEvidenceNote(input.evidenceNote);
  const errors: GuardianConsentErrors = {};
  if ("error" in userUuid) errors.userUuid = userUuid.error;
  if ("error" in evidenceNote) errors.evidenceNote = evidenceNote.error;
  if ("error" in userUuid || "error" in evidenceNote) return { errors };
  return { values: { userUuid: userUuid.value, evidenceNote: evidenceNote.value } };
}

/** Same as back/src/identity/guardianConsent.ts: consent applies under 만 14세, counted in KST from birth_date. */
export const GUARDIAN_CONSENT_AGE = 14;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** Today's date in KST as YYYY-MM-DD. */
export function kstToday(now = new Date()) {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 만 나이 in KST for a YYYY-MM-DD birth date (the backend's koreanAge). */
export function koreanAge(birthDate: string, now = new Date()) {
  const [year, month, day] = birthDate.slice(0, 10).split("-").map(Number);
  const [todayYear, todayMonth, todayDay] = kstToday(now).split("-").map(Number);
  const beforeBirthday = todayMonth < month || (todayMonth === month && todayDay < day);
  return todayYear - year - (beforeBirthday ? 1 : 0);
}

/** No birth date means the age is unknown, which is never treated as under age (the backend's isUnderConsentAge). */
export function isUnderConsentAge(birthDate: string | null, now = new Date()) {
  return birthDate !== null && koreanAge(birthDate, now) < GUARDIAN_CONSENT_AGE;
}
