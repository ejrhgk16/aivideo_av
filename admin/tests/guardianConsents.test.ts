import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  GUARDIAN_EVIDENCE_MAX_LENGTH,
  grantConsentConfirmMessage,
  isUnderConsentAge,
  koreanAge,
  readGrantConsentInput,
} from "@/lib/guardianConsentValidation";

const MEMBER_UUID = "6f1d1c8e-2b1a-4c3d-9e8f-0a1b2c3d4e5f";
const OPERATOR_UUID = "0d1c2b3a-4f5e-4d3c-8b7a-6f5e4d3c2b1a";
const NOTE = "2026-12-05 14:10 보호자(모)와 등록된 번호로 통화, 유료 기능 이용에 동의함을 확인";

let memberRow: Record<string, unknown> | undefined;
let updatedRows: number;
let loggedRows: number;
let listRows: Record<string, unknown>[] = [];
const connection = {
  query: vi.fn(async (sql: string) => {
    if (sql.startsWith("SELECT")) return [memberRow ? [memberRow] : []];
    if (sql.startsWith("UPDATE")) return [{ affectedRows: updatedRows }];
    return [{ affectedRows: loggedRows }];
  }),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};
const listQuery = vi.fn(async (sql: string) => {
  void sql;
  return [listRows];
});
const requireOperator = vi.fn(async () => ({ uuid: OPERATOR_UUID, loginId: "operator", displayName: null }));
const refresh = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { getConnection: async () => connection, query: listQuery } }));
vi.mock("@/lib/auth", () => ({ requireOperator }));
vi.mock("next/cache", () => ({ refresh }));

const { grantGuardianConsent, listGuardianConsentChanges, listPendingGuardianConsents } = await import("@/lib/guardianConsents");
const { confirmGuardianConsent } = await import("@/app/(admin)/guardian-consents/actions");

const calls = () => connection.query.mock.calls.map((call) => call as unknown as [string, unknown[]]);
const selects = () => calls().filter(([sql]) => sql.startsWith("SELECT"));
const writes = () => calls().filter(([sql]) => !sql.startsWith("SELECT"));

beforeEach(() => {
  vi.clearAllMocks();
  memberRow = { id: 42, status: "PENDING" };
  updatedRows = 1;
  loggedRows = 1;
  listRows = [];
});

describe("koreanAge / isUnderConsentAge", () => {
  const now = new Date("2026-12-05T01:57:59+09:00");

  it("counts 만 나이 in KST, turning on the birthday", () => {
    expect(koreanAge("2012-12-05", now)).toBe(14);
    expect(koreanAge("2012-12-06", now)).toBe(13);
    expect(koreanAge("1995-12-07", now)).toBe(30);
    expect(koreanAge(new Date("2013-01-01T00:00:00Z"), now)).toBe(13);
  });

  it("is under consent age only below 14 and only with a birth date", () => {
    expect(isUnderConsentAge("2012-12-06", now)).toBe(true);
    expect(isUnderConsentAge("2012-12-05", now)).toBe(false);
    expect(isUnderConsentAge(null, now)).toBe(false);
  });
});

describe("readGrantConsentInput", () => {
  it("accepts NONE or PENDING with a trimmed evidence note", () => {
    expect(readGrantConsentInput({ userUuid: ` ${MEMBER_UUID} `, previousStatus: "PENDING", evidenceNote: ` ${NOTE} ` })).toEqual({
      values: { userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE },
    });
    expect(readGrantConsentInput({ userUuid: MEMBER_UUID, previousStatus: "NONE", evidenceNote: NOTE })).toEqual({
      values: { userUuid: MEMBER_UUID, previousStatus: "NONE", evidenceNote: NOTE },
    });
  });

  it.each(["", "   ", undefined, null, 42])("requires the evidence note (%j)", (evidenceNote) => {
    expect(readGrantConsentInput({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote })).toEqual({
      errors: { evidenceNote: "증빙 메모를 적어 주세요. 누가·어떻게 보호자 확인을 했는지 남겨야 해요." },
    });
  });

  it(`rejects an evidence note over ${GUARDIAN_EVIDENCE_MAX_LENGTH} characters and says how long it is`, () => {
    const long = "가".repeat(GUARDIAN_EVIDENCE_MAX_LENGTH + 1);
    expect(readGrantConsentInput({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: long })).toEqual({
      errors: { evidenceNote: `증빙 메모는 ${GUARDIAN_EVIDENCE_MAX_LENGTH}자까지 쓸 수 있어요(지금 ${long.length}자).` },
    });
    expect(
      readGrantConsentInput({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: "가".repeat(GUARDIAN_EVIDENCE_MAX_LENGTH) }),
    ).toHaveProperty("values");
  });

  it("rejects an unknown member uuid, a GRANTED start, and reports every bad field together", () => {
    expect(readGrantConsentInput({ userUuid: "42", previousStatus: "PENDING", evidenceNote: NOTE })).toHaveProperty("errors.userUuid");
    expect(readGrantConsentInput({ userUuid: MEMBER_UUID, previousStatus: "GRANTED", evidenceNote: NOTE })).toHaveProperty(
      "errors.previousStatus",
    );
    const all = readGrantConsentInput({ userUuid: "", previousStatus: "DONE", evidenceNote: "" });
    expect("errors" in all ? Object.keys(all.errors) : []).toEqual(["userUuid", "previousStatus", "evidenceNote"]);
  });
});

describe("grantConsentConfirmMessage", () => {
  it("names the member and says the decision cannot be undone", () => {
    const message = grantConsentConfirmMessage("김피카");
    expect(message).toMatch("김피카 님을 보호자 동의 완료(GRANTED)로 바꿀까요?");
    expect(message).toMatch("되돌릴 수 없고");
  });
});

describe("listPendingGuardianConsents", () => {
  it("reads PENDING active members with their birth date as YYYY-MM-DD", async () => {
    listRows = [
      {
        uuid: MEMBER_UUID,
        loginId: "member1",
        displayName: "김피카",
        accountType: "MEMBER",
        status: "ACTIVE",
        birthDate: new Date("2013-01-01T00:00:00Z"),
        guardianConsentStatus: "PENDING",
        requestedAt: new Date("2026-12-04T05:00:00Z"),
      },
    ];
    expect(await listPendingGuardianConsents()).toEqual([
      {
        uuid: MEMBER_UUID,
        loginId: "member1",
        displayName: "김피카",
        accountType: "MEMBER",
        status: "ACTIVE",
        birthDate: "2013-01-01",
        guardianConsentStatus: "PENDING",
        requestedAt: new Date("2026-12-04T05:00:00Z"),
      },
    ]);
    expect(listQuery.mock.calls[0][0]).toMatch(/guardian_consent_status = 'PENDING'/);
    expect(listQuery.mock.calls[0][0]).toMatch(/ORDER BY guardian_consent_updated_at/);
  });
});

describe("listGuardianConsentChanges", () => {
  it("reads the log newest first and clamps the limit", async () => {
    listRows = [
      {
        id: 3,
        userUuid: MEMBER_UUID,
        memberName: "김피카",
        operatorName: "운영자",
        previousStatus: "PENDING",
        status: "GRANTED",
        evidenceNote: NOTE,
        createdAt: new Date("2026-12-05T05:00:00Z"),
      },
    ];
    const [row] = await listGuardianConsentChanges(5);
    expect(row).toEqual({ ...listRows[0] });
    expect(listQuery.mock.calls[0][0]).toMatch(/ORDER BY c\.id DESC\s+LIMIT 5/);
    await listGuardianConsentChanges(1000);
    expect(listQuery.mock.calls[1][0]).toMatch(/LIMIT 20$/);
  });
});

describe("grantGuardianConsent", () => {
  it("locks the row, conditionally updates users, and writes the log in one transaction", async () => {
    expect(await grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE }, OPERATOR_UUID)).toEqual({
      granted: true,
    });
    const [lock] = selects();
    expect(lock[0]).toMatch(/SELECT id, guardian_consent_status AS status FROM users WHERE uuid = \? FOR UPDATE$/);
    expect(lock[1]).toEqual([MEMBER_UUID]);
    const [[update, updateParams], [insert, insertParams]] = writes();
    expect(update).toMatch(
      /^UPDATE users\s+SET guardian_consent_status = 'GRANTED', guardian_consent_updated_at = CURRENT_TIMESTAMP\(3\),\s+updated_at = CURRENT_TIMESTAMP\(3\)\s+WHERE uuid = \? AND guardian_consent_status IN \('NONE', 'PENDING'\)$/,
    );
    expect(updateParams).toEqual([MEMBER_UUID]);
    expect(insert).toMatch(/INSERT INTO guardian_consent_changes \(user_id, operator_user_id, previous_status, status, evidence_note\)/);
    expect(insert).toMatch(/JOIN users o ON o\.uuid = \?/);
    expect(insertParams).toEqual(["PENDING", NOTE, OPERATOR_UUID, MEMBER_UUID]);
    expect(connection.beginTransaction).toHaveBeenCalledBefore(connection.commit as never);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.rollback).not.toHaveBeenCalled();
  });

  it("accepts a decision from NONE and records that as previous_status", async () => {
    memberRow = { id: 42, status: "NONE" };
    expect(await grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "NONE", evidenceNote: NOTE }, OPERATOR_UUID)).toEqual({
      granted: true,
    });
    expect(writes()[1][1]).toEqual(["NONE", NOTE, OPERATOR_UUID, MEMBER_UUID]);
  });

  it("writes nothing when the member is gone", async () => {
    memberRow = undefined;
    expect(await grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE }, OPERATOR_UUID)).toEqual({
      error: "회원을 찾지 못했어요. 목록을 새로 고친 뒤 다시 시도해 주세요.",
    });
    expect(writes()).toHaveLength(0);
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it("refuses a member who is already GRANTED", async () => {
    memberRow = { id: 42, status: "GRANTED" };
    expect(await grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE }, OPERATOR_UUID)).toEqual({
      error: "이미 보호자 동의가 완료된 회원이에요. 목록을 새로 고쳐 확인해 주세요.",
    });
    expect(writes()).toHaveLength(0);
    expect(connection.rollback).toHaveBeenCalled();
  });

  it("refuses when the status changed since the screen was read", async () => {
    memberRow = { id: 42, status: "NONE" };
    expect(await grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE }, OPERATOR_UUID)).toEqual({
      error: "다른 운영자가 먼저 처리했거나 상태가 바뀌었어요. 목록을 새로 고친 뒤 확인해 주세요.",
    });
    expect(writes()).toHaveLength(0);
  });

  it("rolls back when the conditional UPDATE changes no row", async () => {
    updatedRows = 0;
    expect(await grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE }, OPERATOR_UUID)).toEqual({
      error: "다른 운영자가 먼저 처리했거나 상태가 바뀌었어요. 목록을 새로 고친 뒤 확인해 주세요.",
    });
    expect(writes()).toHaveLength(1);
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it("rolls the consent back when the log row cannot be written", async () => {
    loggedRows = 0;
    await expect(
      grantGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE }, OPERATOR_UUID),
    ).rejects.toThrow("Operator not found");
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });
});

describe("confirmGuardianConsent", () => {
  it("checks the operator, returns field errors, and never touches the DB on bad input", async () => {
    expect(await confirmGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: "" })).toEqual({
      errors: { evidenceNote: "증빙 메모를 적어 주세요. 누가·어떻게 보호자 확인을 했는지 남겨야 해요." },
    });
    expect(requireOperator).toHaveBeenCalled();
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("grants as the signed-in operator and refreshes the page", async () => {
    expect(await confirmGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE })).toEqual({
      granted: true,
    });
    expect(writes()[1][1]).toContain(OPERATOR_UUID);
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps a refused decision and a DB failure as a message", async () => {
    memberRow = { id: 42, status: "GRANTED" };
    expect(await confirmGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE })).toEqual({
      message: "이미 보호자 동의가 완료된 회원이에요. 목록을 새로 고쳐 확인해 주세요.",
    });
    memberRow = { id: 42, status: "PENDING" };
    loggedRows = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await confirmGuardianConsent({ userUuid: MEMBER_UUID, previousStatus: "PENDING", evidenceNote: NOTE })).toEqual({
      message: "동의 완료로 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.",
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});
