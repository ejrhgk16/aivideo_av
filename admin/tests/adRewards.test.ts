import { beforeEach, describe, expect, it, vi } from "vitest";

import { readAdRewardOfferInput } from "@/lib/adRewardValidation";

let offerRow: Record<string, unknown> | undefined;
let loggedRows: number;
const connection = {
  query: vi.fn(async (sql: string) =>
    sql.startsWith("SELECT") ? [offerRow ? [offerRow] : []] : [{ affectedRows: sql.startsWith("INSERT") ? loggedRows : 1 }],
  ),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};
const requireOperator = vi.fn(async () => ({ uuid: "operator-uuid", loginId: "operator", displayName: null }));
const refresh = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { getConnection: async () => connection } }));
vi.mock("@/lib/auth", () => ({ requireOperator }));
vi.mock("next/cache", () => ({ refresh }));

const { updateAdRewardOffer } = await import("@/lib/adRewards");
const { saveAdRewardOffer } = await import("@/app/(admin)/ad-rewards/actions");

const writes = () =>
  connection.query.mock.calls.map((call) => call as unknown as [string, unknown[]]).filter(([sql]) => !sql.startsWith("SELECT"));
const noUnits = { adUnitIdAndroid: null, adUnitIdIos: null };
const androidUnit = "ca-app-pub-3940256099942544/5224354917";
const iosUnit = "ca-app-pub-3940256099942544/1712485313";

beforeEach(() => {
  vi.clearAllMocks();
  offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: null, adUnitIdIos: null };
  loggedRows = 1;
});

describe("readAdRewardOfferInput", () => {
  it("accepts whole numbers inside the bounds", () => {
    expect(readAdRewardOfferInput({ rewardPoints: " 20 ", dailyLimit: "100", isActive: true })).toEqual({
      values: { rewardPoints: 20, dailyLimit: 100, isActive: true, ...noUnits },
    });
    expect(readAdRewardOfferInput({ rewardPoints: "10000", dailyLimit: "1", isActive: "yes" })).toEqual({
      values: { rewardPoints: 10000, dailyLimit: 1, isActive: false, ...noUnits },
    });
  });

  it.each(["0", "-1", "1.5", "1e2", "", "abc", "10001"])("rejects reward points %j with a field error", (rewardPoints) => {
    const result = readAdRewardOfferInput({ rewardPoints, dailyLimit: "5", isActive: true });
    expect(result).toEqual({ errors: { rewardPoints: "보상 포인트는 1~10,000 사이 정수로 입력해 주세요." } });
  });

  it.each(["0", "-3", "101", "2.0"])("rejects daily limit %j with a field error", (dailyLimit) => {
    const result = readAdRewardOfferInput({ rewardPoints: "20", dailyLimit, isActive: true });
    expect(result).toEqual({ errors: { dailyLimit: "하루 횟수는 1~100 사이 정수로 입력해 주세요." } });
  });

  it("rejects values that are not strings", () => {
    expect(readAdRewardOfferInput({ rewardPoints: 20, dailyLimit: null })).toHaveProperty("errors.rewardPoints");
    expect(readAdRewardOfferInput(null)).toHaveProperty("errors.dailyLimit");
  });
});

describe("updateAdRewardOffer", () => {
  it("updates the offer and logs the previous and new values with the operator in one transaction", async () => {
    expect(await updateAdRewardOffer("offer-uuid", { rewardPoints: 30, dailyLimit: 3, isActive: false, ...noUnits }, "operator-uuid")).toEqual({
      changed: true,
    });
    const [[update, updateParams], [insert, insertParams]] = writes();
    expect(update).toMatch(
      /^UPDATE ad_reward_offers SET reward_points = \?, daily_limit = \?, is_active = \?, ad_unit_id_android = \?, ad_unit_id_ios = \?,\s+updated_at = CURRENT_TIMESTAMP\(3\)/,
    );
    expect(update).not.toMatch(/code/);
    expect(updateParams).toEqual([30, 3, 0, null, null, 7]);
    expect(insert).toMatch(/INSERT INTO ad_reward_offer_changes[^]*FROM users WHERE uuid = \?/);
    expect(insertParams).toEqual([7, 20, 30, 5, 3, 1, 0, null, null, null, null, "operator-uuid"]);
    expect(connection.query.mock.calls[0][0]).toMatch(/FOR UPDATE$/);
    expect(connection.commit).toHaveBeenCalled();
  });

  it("writes nothing when the values did not change or the offer is missing", async () => {
    expect(await updateAdRewardOffer("offer-uuid", { rewardPoints: 20, dailyLimit: 5, isActive: true, ...noUnits }, "operator-uuid")).toEqual({
      changed: false,
    });
    offerRow = undefined;
    expect((await updateAdRewardOffer("missing", { rewardPoints: 20, dailyLimit: 5, isActive: true, ...noUnits }, "operator-uuid")).error).toBe(
      "광고 보상을 찾지 못했어요.",
    );
    expect(writes()).toHaveLength(0);
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it("saves and logs an ad unit change alone, with the previous and new unit per platform", async () => {
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: androidUnit, adUnitIdIos: "" };
    expect(
      await updateAdRewardOffer(
        "offer-uuid",
        { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: null, adUnitIdIos: iosUnit },
        "operator-uuid",
      ),
    ).toEqual({ changed: true });
    const [[update, updateParams], [insert, insertParams]] = writes();
    expect(update).toMatch(/ad_unit_id_android = \?, ad_unit_id_ios = \?/);
    expect(updateParams).toEqual([20, 5, 1, null, iosUnit, 7]);
    expect(insert).toMatch(/previous_ad_unit_id_android, ad_unit_id_android, previous_ad_unit_id_ios, ad_unit_id_ios/);
    // A blank stored unit is logged as NULL, the same as "no unit".
    expect(insertParams).toEqual([7, 20, 20, 5, 5, 1, 1, androidUnit, null, null, iosUnit, "operator-uuid"]);
  });

  it("treats a blank stored unit as no unit when comparing", async () => {
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: " ", adUnitIdIos: iosUnit };
    expect(
      await updateAdRewardOffer("offer-uuid", { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: null, adUnitIdIos: iosUnit }, "op"),
    ).toEqual({ changed: false });
    expect(writes()).toHaveLength(0);
  });

  it("rolls back the change when the log row cannot be written", async () => {
    loggedRows = 0;
    await expect(updateAdRewardOffer("offer-uuid", { rewardPoints: 30, dailyLimit: 5, isActive: true, ...noUnits }, "gone")).rejects.toThrow();
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });
});

describe("saveAdRewardOffer", () => {
  it("checks the operator first and returns field errors without touching the DB", async () => {
    expect(await saveAdRewardOffer("offer-uuid", { rewardPoints: "0", dailyLimit: "-1", isActive: true })).toEqual({
      errors: {
        rewardPoints: "보상 포인트는 1~10,000 사이 정수로 입력해 주세요.",
        dailyLimit: "하루 횟수는 1~100 사이 정수로 입력해 주세요.",
      },
    });
    expect(requireOperator).toHaveBeenCalled();
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("saves as the signed-in operator and refreshes the page", async () => {
    expect(await saveAdRewardOffer("offer-uuid", { rewardPoints: "20", dailyLimit: "2", isActive: true })).toEqual({ saved: true });
    expect(writes()[1][1]).toContain("operator-uuid");
    expect(refresh).toHaveBeenCalled();
  });

  it("reports an unchanged form, a missing offer, and DB failures as a message", async () => {
    expect(await saveAdRewardOffer("offer-uuid", { rewardPoints: "20", dailyLimit: "5", isActive: true })).toEqual({
      message: "바뀐 값이 없어요.",
    });
    offerRow = undefined;
    expect(await saveAdRewardOffer("missing", { rewardPoints: "20", dailyLimit: "5", isActive: true })).toEqual({
      message: "광고 보상을 찾지 못했어요.",
    });
    expect(await saveAdRewardOffer(42, { rewardPoints: "20", dailyLimit: "5", isActive: true })).toEqual({
      message: "저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
    });
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: null, adUnitIdIos: null };
    loggedRows = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveAdRewardOffer("offer-uuid", { rewardPoints: "25", dailyLimit: "5", isActive: true })).toEqual({
      message: "저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});
