import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";

// Status changes from the project and campaign screens. Publishing and hiding (the cancel action) change only
// SCHEDULED rows; the emergency stop (unpublish) moves PUBLISHED rows to HIDDEN. Nothing is ever deleted. published_at stays the scheduled time, so a
// row published early still appears in the app only from then. back/src/content/publishDue.ts applies the same
// publish rule on a schedule; keep the two in step.

export type StatusChangeResult = { error?: string };

/** An episode the app can play: the playback API needs its FULL video. */
const HAS_FULL_VIDEO = `EXISTS (SELECT 1 FROM content_videos v
  WHERE v.content_type = 'EPISODE' AND v.content_id = e.id AND v.kind = 'FULL')`;

async function inTransaction(work: (connection: PoolConnection) => Promise<StatusChangeResult>) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await (result.error ? connection.rollback() : connection.commit());
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/** A SCHEDULED drama goes public once it has a PUBLISHED episode, so the app never lists a title with nothing to play. */
async function publishDramaWithEpisodes(connection: PoolConnection, dramaId: number) {
  const [result] = await connection.query<ResultSetHeader>(
    `UPDATE dramas d SET d.status = 'PUBLISHED', d.updated_at = CURRENT_TIMESTAMP(3)
      WHERE d.id = ? AND d.status = 'SCHEDULED'
        AND EXISTS (SELECT 1 FROM episodes e WHERE e.drama_id = d.id AND e.status = 'PUBLISHED')`,
    [dramaId],
  );
  return result.affectedRows;
}

/** Publishes the project's SCHEDULED campaigns that have a video, then the project itself if it is SCHEDULED. */
export function publishProject(projectUuid: string) {
  return inTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>("SELECT id FROM dramas WHERE uuid = ? FOR UPDATE", [projectUuid]);
    if (!rows[0]) return { error: "프로젝트를 찾지 못했어요." };
    const [episodes] = await connection.query<ResultSetHeader>(
      `UPDATE episodes e SET e.status = 'PUBLISHED', e.updated_at = CURRENT_TIMESTAMP(3)
        WHERE e.drama_id = ? AND e.status = 'SCHEDULED' AND ${HAS_FULL_VIDEO}`,
      [rows[0].id],
    );
    const dramas = await publishDramaWithEpisodes(connection, rows[0].id);
    return episodes.affectedRows || dramas ? {} : { error: "공개할 수 있는 항목이 없어요. 영상이 있는 공개 예정 캠페인이 필요해요." };
  });
}

/** Publishes one SCHEDULED campaign with a video, and its project if that is still SCHEDULED. */
export function publishCampaign(campaignUuid: string) {
  return inTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>("SELECT id, drama_id AS dramaId FROM episodes WHERE uuid = ? FOR UPDATE", [
      campaignUuid,
    ]);
    if (!rows[0]) return { error: "캠페인을 찾지 못했어요." };
    const [episodes] = await connection.query<ResultSetHeader>(
      `UPDATE episodes e SET e.status = 'PUBLISHED', e.updated_at = CURRENT_TIMESTAMP(3)
        WHERE e.id = ? AND e.status = 'SCHEDULED' AND ${HAS_FULL_VIDEO}`,
      [rows[0].id],
    );
    if (!episodes.affectedRows) return { error: "영상이 있는 공개 예정 캠페인만 공개할 수 있어요." };
    await publishDramaWithEpisodes(connection, rows[0].dramaId);
    return {};
  });
}

/** Cancels a SCHEDULED project: it and its SCHEDULED campaigns become HIDDEN. */
export function hideProject(projectUuid: string) {
  return inTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>(
      "SELECT id FROM dramas WHERE uuid = ? AND status = 'SCHEDULED' FOR UPDATE",
      [projectUuid],
    );
    if (!rows[0]) return { error: "공개 예정인 프로젝트만 취소할 수 있어요." };
    await connection.query(
      "UPDATE dramas SET status = 'HIDDEN', updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND status = 'SCHEDULED'",
      [rows[0].id],
    );
    await connection.query(
      "UPDATE episodes SET status = 'HIDDEN', updated_at = CURRENT_TIMESTAMP(3) WHERE drama_id = ? AND status = 'SCHEDULED'",
      [rows[0].id],
    );
    return {};
  });
}

/** Cancels one SCHEDULED campaign. */
export function hideCampaign(campaignUuid: string) {
  return inTransaction(async (connection) => {
    const [result] = await connection.query<ResultSetHeader>(
      "UPDATE episodes SET status = 'HIDDEN', updated_at = CURRENT_TIMESTAMP(3) WHERE uuid = ? AND status = 'SCHEDULED'",
      [campaignUuid],
    );
    return result.affectedRows ? {} : { error: "공개 예정인 캠페인만 취소할 수 있어요." };
  });
}

/**
 * Emergency stop for a PUBLISHED project: it and its PUBLISHED or SCHEDULED campaigns become HIDDEN. Rows are kept and
 * published_at is untouched, so nothing a viewer bought or watched is lost.
 */
export function unpublishProject(projectUuid: string) {
  return inTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>(
      "SELECT id FROM dramas WHERE uuid = ? AND status = 'PUBLISHED' FOR UPDATE",
      [projectUuid],
    );
    if (!rows[0]) return { error: "공개 중인 프로젝트만 공개 중지할 수 있어요." };
    await connection.query(
      "UPDATE dramas SET status = 'HIDDEN', updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND status = 'PUBLISHED'",
      [rows[0].id],
    );
    await connection.query(
      `UPDATE episodes SET status = 'HIDDEN', updated_at = CURRENT_TIMESTAMP(3)
        WHERE drama_id = ? AND status IN ('PUBLISHED', 'SCHEDULED')`,
      [rows[0].id],
    );
    return {};
  });
}

/**
 * Emergency stop for one PUBLISHED campaign. When it was the project's last PUBLISHED campaign, the project is hidden
 * too, so the app never lists a title with nothing to play (the mirror of publishDramaWithEpisodes).
 */
export function unpublishCampaign(campaignUuid: string) {
  return inTransaction(async (connection) => {
    const [rows] = await connection.query<RowDataPacket[]>(
      "SELECT id, drama_id AS dramaId FROM episodes WHERE uuid = ? AND status = 'PUBLISHED' FOR UPDATE",
      [campaignUuid],
    );
    if (!rows[0]) return { error: "공개 중인 캠페인만 공개 중지할 수 있어요." };
    await connection.query(
      "UPDATE episodes SET status = 'HIDDEN', updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND status = 'PUBLISHED'",
      [rows[0].id],
    );
    await connection.query(
      `UPDATE dramas d SET d.status = 'HIDDEN', d.updated_at = CURRENT_TIMESTAMP(3)
        WHERE d.id = ? AND d.status = 'PUBLISHED'
          AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.drama_id = d.id AND e.status = 'PUBLISHED')`,
      [rows[0].dramaId],
    );
    return {};
  });
}
