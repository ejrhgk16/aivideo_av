import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import type { GrantConsentInput } from "@/lib/guardianConsentValidation";

// 보호자 동의 처리 화면의 DB 조회·쓰기. back이 users.guardian_consent_status·guardian_consent_updated_at과
// guardian_consent_changes 표를 소유하고, admin은 "동의 확인(GRANTED)"만 한다. 규칙은 back/README.md의 출시
// 배포 절차 2번 그대로다: 조건부 UPDATE로 바뀐 행이 1개인지 확인한 뒤, 같은 트랜잭션에서
// guardian_consent_changes에 누가·언제·전→후 상태·증빙 메모를 남긴다. 되돌리는 UPDATE는 두지 않는다.

export type PendingGuardianConsentRow = {
  uuid: string;
  loginId: string | null;
  displayName: string | null;
  accountType: string;
  status: string;
  /** `YYYY-MM-DD`; null when onboarding did not store one. */
  birthDate: string | null;
  guardianConsentStatus: string;
  requestedAt: Date | null;
};

export type GuardianConsentChangeRow = {
  id: number;
  userUuid: string;
  memberName: string;
  operatorName: string;
  previousStatus: string;
  status: string;
  evidenceNote: string;
  createdAt: Date;
};

const toDateOnly = (value: unknown): string | null => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" && value ? value.slice(0, 10) : null;
};

/** Members the app asked to confirm (PENDING). The app sets PENDING from its onboarding screen. */
export async function listPendingGuardianConsents(): Promise<PendingGuardianConsentRow[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT uuid, login_id AS loginId, display_name AS displayName, account_type AS accountType, status,
            birth_date AS birthDate, guardian_consent_status AS guardianConsentStatus,
            guardian_consent_updated_at AS requestedAt
       FROM users
      WHERE guardian_consent_status = 'PENDING' AND status = 'ACTIVE'
      ORDER BY guardian_consent_updated_at ASC, id ASC`,
  );
  return rows.map((row) => ({
    uuid: row.uuid,
    loginId: row.loginId ?? null,
    displayName: row.displayName ?? null,
    accountType: row.accountType,
    status: row.status,
    birthDate: toDateOnly(row.birthDate),
    guardianConsentStatus: row.guardianConsentStatus,
    requestedAt: row.requestedAt ?? null,
  }));
}

/** Recent decisions, newest first, for the operator to check what was recorded and on what evidence. */
export async function listGuardianConsentChanges(limit = 20): Promise<GuardianConsentChangeRow[]> {
  const size = Number.isInteger(limit) && limit > 0 && limit <= 100 ? limit : 20;
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT c.id, u.uuid AS userUuid, COALESCE(u.display_name, u.login_id, u.uuid) AS memberName,
            COALESCE(o.display_name, o.login_id, '알 수 없음') AS operatorName,
            c.previous_status AS previousStatus, c.status, c.evidence_note AS evidenceNote, c.created_at AS createdAt
       FROM guardian_consent_changes c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN users o ON o.id = c.operator_user_id
      ORDER BY c.id DESC
      LIMIT ${size}`,
  );
  return rows.map((row) => ({
    id: Number(row.id),
    userUuid: row.userUuid,
    memberName: row.memberName,
    operatorName: row.operatorName,
    previousStatus: row.previousStatus,
    status: row.status,
    evidenceNote: row.evidenceNote,
    createdAt: row.createdAt,
  }));
}

export type GrantConsentResult = { error?: string; granted?: boolean };

const NOT_FOUND = "회원을 찾지 못했어요. 목록을 새로 고친 뒤 다시 시도해 주세요.";
const ALREADY_GRANTED = "이미 보호자 동의가 완료된 회원이에요. 목록을 새로 고쳐 확인해 주세요.";
const CHANGED_ELSEWHERE = "다른 운영자가 먼저 처리했거나 상태가 바뀌었어요. 목록을 새로 고친 뒤 확인해 주세요.";

/**
 * Records one operator decision. One transaction, as back/README.md 출시 배포 절차 2번 says:
 * 1. lock the member row and check the status still is what the operator saw,
 * 2. conditional UPDATE (NONE/PENDING → GRANTED) and require exactly 1 changed row,
 * 3. INSERT the log row (who, from/to, evidence note); a log that cannot be written cancels the change.
 */
export async function grantGuardianConsent(input: GrantConsentInput, operatorUuid: string): Promise<GrantConsentResult> {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<RowDataPacket[]>(
      "SELECT id, guardian_consent_status AS status FROM users WHERE uuid = ? FOR UPDATE",
      [input.userUuid],
    );
    const member = rows[0];
    if (!member) {
      await connection.rollback();
      return { error: NOT_FOUND };
    }
    if (member.status !== input.previousStatus) {
      await connection.rollback();
      return { error: member.status === "GRANTED" ? ALREADY_GRANTED : CHANGED_ELSEWHERE };
    }
    const [updated] = await connection.query<ResultSetHeader>(
      `UPDATE users
          SET guardian_consent_status = 'GRANTED', guardian_consent_updated_at = CURRENT_TIMESTAMP(3),
              updated_at = CURRENT_TIMESTAMP(3)
        WHERE uuid = ? AND guardian_consent_status IN ('NONE', 'PENDING')`,
      [input.userUuid],
    );
    if (updated.affectedRows !== 1) {
      await connection.rollback();
      return { error: member.status === "GRANTED" ? ALREADY_GRANTED : CHANGED_ELSEWHERE };
    }
    const [logged] = await connection.query<ResultSetHeader>(
      `INSERT INTO guardian_consent_changes (user_id, operator_user_id, previous_status, status, evidence_note)
       SELECT u.id, o.id, ?, 'GRANTED', ?
         FROM users u JOIN users o ON o.uuid = ?
        WHERE u.uuid = ?`,
      [input.previousStatus, input.evidenceNote, operatorUuid, input.userUuid],
    );
    // No consent without its log row.
    if (logged.affectedRows !== 1) throw new Error("Operator not found while logging a guardian consent change.");
    await connection.commit();
    return { granted: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
