import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let userRow: Record<string, unknown> | undefined;
let updatedRows: number;
let loggedRows: number;
const connection = {
  query: vi.fn(async (sql: string) =>
    sql.startsWith("SELECT")
      ? [userRow ? [userRow] : []]
      : [{ affectedRows: sql.startsWith("INSERT") ? loggedRows : updatedRows }],
  ),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};
const dbQuery = vi.fn<(sql: string, params?: unknown[]) => Promise<unknown[]>>(async () => [[]]);
const requireOperator = vi.fn(async () => ({ uuid: "operator-uuid", loginId: "operator", displayName: null }));
const refresh = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { getConnection: async () => connection, query: dbQuery } }));
vi.mock("@/lib/auth", () => ({ requireOperator }));
vi.mock("next/cache", () => ({ refresh }));

const { consentRefusal, grantGuardianConsent, listConsentCandidates } = await import("@/lib/guardianConsents");
const { grantConsent } = await import("@/app/(admin)/guardian-consents/actions");

const userUuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
const statements = () => connection.query.mock.calls.map((call) => call as unknown as [string, unknown[]]);
const writes = () => statements().filter(([sql]) => !sql.startsWith("SELECT"));

const child = { accountType: "MEMBER", birthDate: "2015-03-02" };

beforeEach(() => {
  vi.clearAllMocks();
  // 2026-12-15 09:00 KST.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T00:00:00Z"));
  userRow = { ...child, guardianConsentStatus: "PENDING" };
  updatedRows = 1;
  loggedRows = 1;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("grantGuardianConsent", () => {
  it("changes only the consent columns while the status is still the one read, and logs it in one transaction", async () => {
    await expect(grantGuardianConsent(userUuid, "보호자 본인인증", "operator-uuid")).resolves.toEqual({});

    const [select] = statements();
    expect(select[0]).toMatch(/FROM users WHERE uuid = \?$/);
    expect(select[0]).not.toContain("FOR UPDATE");
    const [update, insert] = writes();
    expect(update[0]).toMatch(/^UPDATE users SET guardian_consent_status = 'GRANTED', guardian_consent_updated_at = CURRENT_TIMESTAMP\(3\),\s+updated_at = CURRENT_TIMESTAMP\(3\)\s+WHERE uuid = \? AND guardian_consent_status = \?$/);
    expect(update[1]).toEqual([userUuid, "PENDING"]);
    expect(insert[0]).toMatch(/^INSERT INTO guardian_consent_changes \(user_id, operator_user_id, previous_status, status, evidence_note\)/);
    expect(insert[1]).toEqual(["PENDING", "보호자 본인인증", "operator-uuid", userUuid]);
    expect(writes()).toHaveLength(2);
    expect(connection.commit).toHaveBeenCalledOnce();
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledOnce();
  });

  it("logs NONE as the previous status", async () => {
    userRow = { ...child, accountType: "GUEST", guardianConsentStatus: "NONE" };
    await grantGuardianConsent(userUuid, "서류 확인", "operator-uuid");
    expect(writes()[0][1]).toEqual([userUuid, "NONE"]);
    expect(writes()[1][1][0]).toBe("NONE");
  });

  it.each([
    ["a missing user", undefined, "사용자를 찾지 못했어요."],
    ["an operator", { ...child, accountType: "OPERATOR", guardianConsentStatus: "NONE" }, "운영자·파트너 계정은 보호자 동의 대상이 아니에요."],
    ["a partner", { ...child, accountType: "PARTNER", guardianConsentStatus: "PENDING" }, "운영자·파트너 계정은 보호자 동의 대상이 아니에요."],
    ["an already granted user", { ...child, guardianConsentStatus: "GRANTED" }, "이미 보호자 동의가 완료된 사용자예요."],
    [
      "a user without a birth date",
      { ...child, birthDate: null, guardianConsentStatus: "NONE" },
      "생년월일이 없는 사용자는 동의를 기록할 수 없어요. 앱에서 첫 이용 설정을 먼저 마쳐야 해요.",
    ],
    ["an adult", { ...child, birthDate: "1990-01-01", guardianConsentStatus: "PENDING" }, "만 14세 이상 사용자는 보호자 동의 대상이 아니에요."],
    ["a user who turned 14 today", { ...child, birthDate: "2012-12-15", guardianConsentStatus: "NONE" }, "만 14세 이상 사용자는 보호자 동의 대상이 아니에요."],
  ])("refuses %s without writing", async (_case, row, error) => {
    userRow = row;
    await expect(grantGuardianConsent(userUuid, "메모", "operator-uuid")).resolves.toEqual({ error });
    expect(writes()).toEqual([]);
    expect(connection.rollback).toHaveBeenCalledOnce();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledOnce();
  });

  it("rolls back without logging when the status changed before the update", async () => {
    updatedRows = 0;
    await expect(grantGuardianConsent(userUuid, "메모", "operator-uuid")).resolves.toHaveProperty("error");
    expect(writes()).toHaveLength(1);
    expect(connection.rollback).toHaveBeenCalledOnce();
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it("rolls back the consent change when the log row is not written", async () => {
    loggedRows = 0;
    await expect(grantGuardianConsent(userUuid, "메모", "missing-operator")).rejects.toThrow();
    expect(connection.rollback).toHaveBeenCalledOnce();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledOnce();
  });
});

describe("consentRefusal", () => {
  it("allows a consumer until the day before the 14th birthday, counted in KST", () => {
    const pending = { accountType: "MEMBER", guardianConsentStatus: "PENDING" };
    expect(consentRefusal({ ...pending, birthDate: "2012-12-16" })).toBeNull();
    expect(consentRefusal({ ...pending, birthDate: "2012-12-15" })).not.toBeNull();
    // 2026-12-14 23:59 KST: still the day before the birthday, although UTC is already 14:59 the same day.
    expect(consentRefusal({ ...pending, birthDate: "2012-12-15" }, new Date("2026-12-14T14:59:00Z"))).toBeNull();
    // 2026-12-15 00:00 KST: the birthday has started in KST while UTC is still 12월 14일.
    expect(consentRefusal({ ...pending, birthDate: "2012-12-15" }, new Date("2026-12-14T15:00:00Z"))).not.toBeNull();
  });
});

describe("listConsentCandidates", () => {
  it("lists only active consumers with a birth date under 14 in KST, PENDING first", async () => {
    await listConsentCandidates(50, new Date("2026-12-14T15:00:00Z"));
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toMatch(/account_type NOT IN \(\?, \?\) AND status = 'ACTIVE' AND guardian_consent_status IN \('NONE', 'PENDING'\)/);
    expect(sql).toMatch(/birth_date IS NOT NULL AND birth_date > DATE_SUB\(\?, INTERVAL 14 YEAR\)/);
    expect(sql).toMatch(/ORDER BY guardian_consent_status = 'PENDING' DESC/);
    // The KST date, not the UTC one.
    expect(params).toEqual(["OPERATOR", "PARTNER", "2026-12-15", 50]);
  });
});

describe("grantConsent", () => {
  it("checks the operator before reading the input", async () => {
    requireOperator.mockRejectedValueOnce(new Error("redirect"));
    await expect(grantConsent({ userUuid, evidenceNote: "메모" })).rejects.toThrow("redirect");
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("returns field errors without touching the database", async () => {
    await expect(grantConsent({ userUuid: "nope", evidenceNote: " " })).resolves.toEqual({
      errors: { userUuid: expect.any(String), evidenceNote: expect.any(String) },
    });
    expect(requireOperator).toHaveBeenCalledOnce();
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("grants as the signed-in operator and refreshes", async () => {
    await expect(grantConsent({ userUuid: userUuid.toUpperCase(), evidenceNote: " 메모 " })).resolves.toEqual({ granted: true });
    expect(writes()[1][1]).toEqual(["PENDING", "메모", "operator-uuid", userUuid]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("returns a refusal as a message without refreshing", async () => {
    userRow = { ...child, guardianConsentStatus: "GRANTED" };
    await expect(grantConsent({ userUuid, evidenceNote: "메모" })).resolves.toEqual({ message: "이미 보호자 동의가 완료된 사용자예요." });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("hides a database failure behind a retry message", async () => {
    loggedRows = 0;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(grantConsent({ userUuid, evidenceNote: "메모" })).resolves.toEqual({
      message: "저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
    });
    expect(error).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
