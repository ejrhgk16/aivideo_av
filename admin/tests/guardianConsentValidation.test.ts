import { describe, expect, it } from "vitest";

import {
  EVIDENCE_NOTE_MAX_LENGTH,
  isUnderConsentAge,
  koreanAge,
  kstToday,
  readEvidenceNote,
  readGuardianConsentGrant,
  readUserUuid,
} from "@/lib/guardianConsentValidation";

const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("readUserUuid", () => {
  it("trims and lowercases a UUID", () => {
    expect(readUserUuid(`  ${uuid.toUpperCase()} `)).toEqual({ value: uuid });
  });

  it("refuses anything that is not 8-4-4-4-12 hex", () => {
    for (const value of ["", "abc", `${uuid}0`, uuid.replaceAll("-", ""), "0f8fad5b-d9cb-469f-a165-70867728950g", 42, null]) {
      expect(readUserUuid(value)).toHaveProperty("error");
    }
  });
});

describe("readEvidenceNote", () => {
  it("trims and requires at least one character", () => {
    expect(readEvidenceNote("  보호자 휴대폰 본인인증 완료  ")).toEqual({ value: "보호자 휴대폰 본인인증 완료" });
    for (const value of ["", "   ", undefined, 3]) expect(readEvidenceNote(value)).toHaveProperty("error");
  });

  it("allows 500 characters and refuses 501 after trimming", () => {
    expect(readEvidenceNote(` ${"가".repeat(EVIDENCE_NOTE_MAX_LENGTH)} `)).toEqual({ value: "가".repeat(500) });
    expect(readEvidenceNote("가".repeat(EVIDENCE_NOTE_MAX_LENGTH + 1))).toEqual({
      error: "증빙 메모는 500자 이하로 입력해 주세요.",
    });
  });
});

describe("readGuardianConsentGrant", () => {
  it("returns both values when valid", () => {
    expect(readGuardianConsentGrant({ userUuid: uuid, evidenceNote: " 서류 확인 " })).toEqual({
      values: { userUuid: uuid, evidenceNote: "서류 확인" },
    });
  });

  it("reports every invalid field, including a missing input", () => {
    expect(readGuardianConsentGrant({ userUuid: "nope", evidenceNote: "" })).toEqual({
      errors: { userUuid: expect.any(String), evidenceNote: expect.any(String) },
    });
    expect(readGuardianConsentGrant(undefined)).toHaveProperty("errors.userUuid");
  });
});

describe("isUnderConsentAge", () => {
  // 2026-02-28 12:00 KST.
  const now = new Date("2026-02-28T03:00:00Z");

  it("matches the backend: unknown birth date is never under age", () => {
    expect(isUnderConsentAge(null, now)).toBe(false);
  });

  it("counts 만 나이 in KST with the birthday as the boundary", () => {
    expect(koreanAge("2012-02-28", now)).toBe(14);
    expect(isUnderConsentAge("2012-02-28", now)).toBe(false);
    expect(isUnderConsentAge("2012-03-01", now)).toBe(true);
    // 2월 29일 birthdays turn 14 on 3월 1일 in a non-leap year.
    expect(isUnderConsentAge("2012-02-29", now)).toBe(true);
    expect(isUnderConsentAge("2012-02-29", new Date("2026-02-28T15:00:00Z"))).toBe(false);
  });

  it("uses the KST date", () => {
    expect(kstToday(new Date("2026-12-14T14:59:59Z"))).toBe("2026-12-14");
    expect(kstToday(new Date("2026-12-14T15:00:00Z"))).toBe("2026-12-15");
  });
});
