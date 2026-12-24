import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isUnderConsentAge, kstToday } from "@/lib/guardianConsentValidation";

// Guardian consent (back/README.md 출시 배포 절차 2): GRANTED can only be recorded here by an operator, with the
// evidence it was based on. The admin DB account may read users and UPDATE only the three consent columns, and may
// only SELECT/INSERT guardian_consent_changes (README.md "DB 계정"), so every write below stays inside that.

export type GuardianConsentStatus = "NONE" | "PENDING" | "GRANTED";

export type ConsentTarget = {
  uuid: string;
  loginId: string | null;
  displayName: string | null;
  accountType: string;
  status: string;
  birthDate: string | null;
  guardianConsentStatus: GuardianConsentStatus;
  guardianConsentUpdatedAt: Date | null;
  createdAt: Date;
};

export type ConsentChange = {
  id: number;
  userUuid: string;
  userName: string | null;
  operatorName: string | null;
  previousStatus: GuardianConsentStatus;
  status: GuardianConsentStatus;
  evidenceNote: string;
  createdAt: Date;
};

/** Operator and partner accounts are not consumers, so consent does not apply to them. */
const NOT_A_CONSUMER = ["OPERATOR", "PARTNER"];

const TARGET_COLUMNS = `uuid, login_id AS loginId, display_name AS displayName, account_type AS accountType, status,
  DATE_FORMAT(birth_date, '%Y-%m-%d') AS birthDate, guardian_consent_status AS guardianConsentStatus,
  guardian_consent_updated_at AS guardianConsentUpdatedAt, created_at AS createdAt`;

export async function findConsentTarget(userUuid: string): Promise<ConsentTarget | null> {
  const [rows] = await db.query<RowDataPacket[]>(`SELECT ${TARGET_COLUMNS} FROM users WHERE uuid = ?`, [userUuid]);
  return (rows[0] as ConsentTarget | undefined) ?? null;
}

/**
 * Active consumer accounts under 만 14세 (KST) without consent, PENDING (asked for it) first, then the newest accounts.
 * Under 14 means born after the KST date 14 years ago, the same day boundary as isUnderConsentAge; DATE_SUB keeps
 * a 2월 29일 today valid. No birth date means the age is unknown, so those accounts are left out.
 */
export async function listConsentCandidates(limit = 50, now = new Date()): Promise<ConsentTarget[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT ${TARGET_COLUMNS} FROM users
      WHERE account_type NOT IN (?, ?) AND status = 'ACTIVE' AND guardian_consent_status IN ('NONE', 'PENDING')
        AND birth_date IS NOT NULL AND birth_date > DATE_SUB(?, INTERVAL 14 YEAR)
      ORDER BY guardian_consent_status = 'PENDING' DESC, created_at DESC, id DESC
      LIMIT ?`,
    [...NOT_A_CONSUMER, kstToday(now), limit],
  );
  return rows as ConsentTarget[];
}

export async function listRecentConsentChanges(limit = 20): Promise<ConsentChange[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT c.id, u.uuid AS userUuid, COALESCE(u.display_name, u.login_id) AS userName,
            COALESCE(op.display_name, op.login_id) AS operatorName, c.previous_status AS previousStatus, c.status,
            c.evidence_note AS evidenceNote, c.created_at AS createdAt
       FROM guardian_consent_changes c
       JOIN users u ON u.id = c.user_id
       JOIN users op ON op.id = c.operator_user_id
      ORDER BY c.id DESC
      LIMIT ?`,
    [limit],
  );
  return rows as ConsentChange[];
}

/** Why a user cannot be granted, or null. Shared by the screen (hides the form) and the grant (refuses). */
export function consentRefusal(
  user: { accountType: string; birthDate: string | null; guardianConsentStatus: string },
  now = new Date(),
) {
  if (NOT_A_CONSUMER.includes(user.accountType)) return "운영자·파트너 계정은 보호자 동의 대상이 아니에요.";
  if (user.guardianConsentStatus === "GRANTED") return "이미 보호자 동의가 완료된 사용자예요.";
  if (user.birthDate === null) return "생년월일이 없는 사용자는 동의를 기록할 수 없어요. 앱에서 첫 이용 설정을 먼저 마쳐야 해요.";
  if (!isUnderConsentAge(user.birthDate, now)) return "만 14세 이상 사용자는 보호자 동의 대상이 아니에요.";
  return null;
}

/**
 * Records GRANTED for one user with the operator and evidence, in one transaction: read the user and check the rule,
 * change the three consent columns only while the status is still the one read (no FOR UPDATE: the admin account has
 * only column UPDATE on users), then write the log row. Either both rows change or neither does.
 */
export async function grantGuardianConsent(
  userUuid: string,
  evidenceNote: string,
  operatorUuid: string,
): Promise<{ error?: string }> {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.query<RowDataPacket[]>(
      `SELECT account_type AS accountType, DATE_FORMAT(birth_date, '%Y-%m-%d') AS birthDate,
              guardian_consent_status AS guardianConsentStatus
         FROM users WHERE uuid = ?`,
      [userUuid],
    );
    const user = users[0];
    const refused = !user ? "사용자를 찾지 못했어요." : consentRefusal(user as Parameters<typeof consentRefusal>[0]);
    if (refused) {
      await connection.rollback();
      return { error: refused };
    }
    const [updated] = await connection.query<ResultSetHeader>(
      `UPDATE users SET guardian_consent_status = 'GRANTED', guardian_consent_updated_at = CURRENT_TIMESTAMP(3),
              updated_at = CURRENT_TIMESTAMP(3)
        WHERE uuid = ? AND guardian_consent_status = ?`,
      [userUuid, user.guardianConsentStatus],
    );
    if (updated.affectedRows !== 1) {
      await connection.rollback();
      return { error: "동의 상태가 바뀌어 저장하지 않았어요. 화면을 새로 고친 뒤 다시 확인해 주세요." };
    }
    const [logged] = await connection.query<ResultSetHeader>(
      `INSERT INTO guardian_consent_changes (user_id, operator_user_id, previous_status, status, evidence_note)
       SELECT u.id, op.id, ?, 'GRANTED', ? FROM users u JOIN users op ON op.uuid = ? WHERE u.uuid = ?`,
      [user.guardianConsentStatus, evidenceNote, operatorUuid, userUuid],
    );
    // No consent change without its log row.
    if (logged.affectedRows !== 1) throw new Error("Operator not found while logging a guardian consent change.");
    await connection.commit();
    return {};
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
