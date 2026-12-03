import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";

import type { AdRewardOfferValues } from "@/lib/adRewardValidation";
import { db } from "@/lib/db";

// Rewarded-ad offers the app lists (GET /me/ad-rewards reads the same rows, so a change applies at once). code is
// fixed. Every change also appends a row to ad_reward_offer_changes with the operator and the previous values.

export type AdRewardOfferRow = AdRewardOfferValues & { uuid: string; code: string; updatedAt: Date };

export async function listAdRewardOffers(): Promise<AdRewardOfferRow[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT uuid, code, reward_points AS rewardPoints, daily_limit AS dailyLimit, is_active AS isActive, updated_at AS updatedAt
       FROM ad_reward_offers ORDER BY id`,
  );
  return rows.map((row) => ({
    uuid: row.uuid,
    code: row.code,
    rewardPoints: Number(row.rewardPoints),
    dailyLimit: Number(row.dailyLimit),
    isActive: Boolean(row.isActive),
    updatedAt: row.updatedAt,
  }));
}

export async function updateAdRewardOffer(
  offerUuid: string,
  values: AdRewardOfferValues,
  operatorUuid: string,
): Promise<{ error?: string; changed?: boolean }> {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [offers] = await connection.query<RowDataPacket[]>(
      "SELECT id, reward_points AS rewardPoints, daily_limit AS dailyLimit, is_active AS isActive FROM ad_reward_offers WHERE uuid = ? FOR UPDATE",
      [offerUuid],
    );
    const offer = offers[0];
    if (!offer) {
      await connection.rollback();
      return { error: "광고 보상을 찾지 못했어요." };
    }
    const previous = {
      rewardPoints: Number(offer.rewardPoints),
      dailyLimit: Number(offer.dailyLimit),
      isActive: Boolean(offer.isActive),
    };
    if (
      previous.rewardPoints === values.rewardPoints &&
      previous.dailyLimit === values.dailyLimit &&
      previous.isActive === values.isActive
    ) {
      await connection.rollback();
      return { changed: false };
    }
    await connection.query(
      `UPDATE ad_reward_offers SET reward_points = ?, daily_limit = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP(3)
        WHERE id = ?`,
      [values.rewardPoints, values.dailyLimit, values.isActive ? 1 : 0, offer.id],
    );
    const [logged] = await connection.query<ResultSetHeader>(
      `INSERT INTO ad_reward_offer_changes
         (ad_reward_offer_id, operator_user_id, previous_reward_points, reward_points, previous_daily_limit, daily_limit,
          previous_is_active, is_active)
       SELECT ?, id, ?, ?, ?, ?, ?, ? FROM users WHERE uuid = ?`,
      [
        offer.id,
        previous.rewardPoints,
        values.rewardPoints,
        previous.dailyLimit,
        values.dailyLimit,
        previous.isActive ? 1 : 0,
        values.isActive ? 1 : 0,
        operatorUuid,
      ],
    );
    // No change without its log row.
    if (logged.affectedRows !== 1) throw new Error("Operator not found while logging an ad reward offer change.");
    await connection.commit();
    return { changed: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
