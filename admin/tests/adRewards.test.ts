import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AD_UNIT_MAX_LENGTH,
  adUnitWarning,
  readAdRewardOfferInput,
  rewardPointsConfirmMessage,
} from "@/lib/adRewardValidation";

const ANDROID = "ca-app-pub-3940256099942544/5224354917";
const IOS = "ca-app-pub-3940256099942544/1712485313";

let offerRow: Record<string, unknown> | undefined;
let loggedRows: number;
let listRows: Record<string, unknown>[] = [];
const connection = {
  query: vi.fn(async (sql: string) =>
    sql.startsWith("SELECT") ? [offerRow ? [offerRow] : []] : [{ affectedRows: sql.startsWith("INSERT") ? loggedRows : 1 }],
  ),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};
const listQuery = vi.fn(async (sql: string) => {
  void sql;
  return [listRows];
});
const requireOperator = vi.fn(async () => ({ uuid: "operator-uuid", loginId: "operator", displayName: null }));
const refresh = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { getConnection: async () => connection, query: listQuery } }));
vi.mock("@/lib/auth", () => ({ requireOperator }));
vi.mock("next/cache", () => ({ refresh }));

const { listAdRewardOffers, updateAdRewardOffer } = await import("@/lib/adRewards");
const { saveAdRewardOffer } = await import("@/app/(admin)/ad-rewards/actions");

const writes = () =>
  connection.query.mock.calls.map((call) => call as unknown as [string, unknown[]]).filter(([sql]) => !sql.startsWith("SELECT"));

beforeEach(() => {
  vi.clearAllMocks();
  offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: null, adUnitIdIos: null };
  loggedRows = 1;
  listRows = [];
});

describe("readAdRewardOfferInput", () => {
  it("accepts whole numbers inside the bounds and an empty ad unit as 'not linked'", () => {
    expect(
      readAdRewardOfferInput({ rewardPoints: " 20 ", dailyLimit: "100", isActive: true, adUnitIdAndroid: "", adUnitIdIos: " " }),
    ).toEqual({ values: { rewardPoints: 20, dailyLimit: 100, isActive: true, adUnitIdAndroid: null, adUnitIdIos: null } });
    expect(
      readAdRewardOfferInput({ rewardPoints: "10000", dailyLimit: "1", isActive: "yes", adUnitIdAndroid: ANDROID, adUnitIdIos: IOS }),
    ).toEqual({ values: { rewardPoints: 10000, dailyLimit: 1, isActive: false, adUnitIdAndroid: ANDROID, adUnitIdIos: IOS } });
  });

  it.each(["0", "-1", "1.5", "1e2", "", "abc", "10001"])("rejects reward points %j with a field error", (rewardPoints) => {
    const result = readAdRewardOfferInput({ rewardPoints, dailyLimit: "5", isActive: true, adUnitIdAndroid: "", adUnitIdIos: "" });
    expect(result).toEqual({ errors: { rewardPoints: "보상 포인트는 1~10,000 사이 정수로 입력해 주세요." } });
  });

  it.each(["0", "-3", "101", "2.0"])("rejects daily limit %j with a field error", (dailyLimit) => {
    const result = readAdRewardOfferInput({ rewardPoints: "20", dailyLimit, isActive: true, adUnitIdAndroid: "", adUnitIdIos: "" });
    expect(result).toEqual({ errors: { dailyLimit: "하루 횟수는 1~100 사이 정수로 입력해 주세요." } });
  });

  it("rejects values that are not strings", () => {
    expect(readAdRewardOfferInput({ rewardPoints: 20, dailyLimit: null })).toHaveProperty("errors.rewardPoints");
    expect(readAdRewardOfferInput(null)).toHaveProperty("errors.dailyLimit");
  });

  it("trims a valid ad unit id", () => {
    const result = readAdRewardOfferInput({
      rewardPoints: "20",
      dailyLimit: "5",
      isActive: true,
      adUnitIdAndroid: `  ${ANDROID}  `,
      adUnitIdIos: "",
    });
    expect(result).toEqual({ values: { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: ANDROID, adUnitIdIos: null } });
  });

  it.each([
    "ca-app-pub-3940256099942544", // no unit part
    "ca-app-pub-3940256099942544/5224", // unit part too short
    "pub-3940256099942544/5224354917", // publisher prefix missing
    "ca-app-pub-3940256099942544/522435491x", // not digits
    "https://apps.admob.com/ca-app-pub-3940256099942544/5224354917",
  ])("rejects ad unit %j with the format error", (adUnitIdAndroid) => {
    const result = readAdRewardOfferInput({ rewardPoints: "20", dailyLimit: "5", isActive: true, adUnitIdAndroid, adUnitIdIos: "" });
    expect(result).toEqual({
      errors: { adUnitIdAndroid: "ca-app-pub-0000000000000000/0000000000 형식의 광고 단위 ID를 입력해 주세요." },
    });
  });

  it("tells an AdMob app id (~) apart from a rewarded unit id (/)", () => {
    const result = readAdRewardOfferInput({
      rewardPoints: "20",
      dailyLimit: "5",
      isActive: true,
      adUnitIdAndroid: "ca-app-pub-3940256099942544~3347511713",
      adUnitIdIos: "",
    });
    expect(result).toHaveProperty(
      "errors.adUnitIdAndroid",
      "앱 ID(ca-app-pub-…~…)가 아니라 보상형 광고 단위 ID(ca-app-pub-…/…)예요.",
    );
  });

  it(`rejects a unit id longer than the column (${AD_UNIT_MAX_LENGTH})`, () => {
    const tooLong = `ca-app-pub-${"1".repeat(16)}/${"2".repeat(90)}`;
    const result = readAdRewardOfferInput({ rewardPoints: "20", dailyLimit: "5", isActive: true, adUnitIdAndroid: tooLong, adUnitIdIos: "" });
    expect(result).toHaveProperty("errors.adUnitIdAndroid");
  });

  it("reports both unit fields and keeps the point/daily errors together", () => {
    const result = readAdRewardOfferInput({ rewardPoints: "0", dailyLimit: "5", isActive: true, adUnitIdAndroid: "nope", adUnitIdIos: "nope" });
    expect(result).toHaveProperty("errors.rewardPoints");
    expect(result).toHaveProperty("errors.adUnitIdAndroid");
    expect(result).toHaveProperty("errors.adUnitIdIos");
  });
});

describe("adUnitWarning", () => {
  it("warns only for an active offer without any unit", () => {
    expect(adUnitWarning(true, { adUnitIdAndroid: null, adUnitIdIos: null })).toMatch("활성인데 광고 단위가 없어요");
    expect(adUnitWarning(true, { adUnitIdAndroid: " ", adUnitIdIos: "" })).toMatch("활성인데 광고 단위가 없어요");
    expect(adUnitWarning(true, { adUnitIdAndroid: ANDROID, adUnitIdIos: null })).toBeNull();
    expect(adUnitWarning(true, { adUnitIdAndroid: null, adUnitIdIos: IOS })).toBeNull();
    expect(adUnitWarning(false, { adUnitIdAndroid: null, adUnitIdIos: null })).toBeNull();
  });
});

describe("rewardPointsConfirmMessage", () => {
  it("asks to change the AdMob amount to the same number", () => {
    const message = rewardPointsConfirmMessage("30");
    expect(message).toMatch("보상 포인트를 30P로 바꿀까요?");
    expect(message).toMatch("AdMob 광고 단위에 설정한 보상 금액과 같아야 지급돼요");
  });
});

describe("listAdRewardOffers", () => {
  it("reads the ad units with each offer", async () => {
    listRows = [
      { uuid: "offer-uuid", code: "AD_REWARD_DEFAULT", rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: ANDROID, adUnitIdIos: "", updatedAt: new Date("2026-12-05T00:00:00Z") },
    ];
    expect(await listAdRewardOffers()).toEqual([
      {
        uuid: "offer-uuid",
        code: "AD_REWARD_DEFAULT",
        rewardPoints: 20,
        dailyLimit: 5,
        isActive: true,
        adUnitIdAndroid: ANDROID,
        adUnitIdIos: null,
        updatedAt: new Date("2026-12-05T00:00:00Z"),
      },
    ]);
    expect(listQuery.mock.calls[0][0]).toMatch(/ad_unit_id_android AS adUnitIdAndroid, ad_unit_id_ios AS adUnitIdIos/);
  });
});

describe("updateAdRewardOffer", () => {
  it("updates the offer with its units and logs the previous and new values in one transaction", async () => {
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: null, adUnitIdIos: IOS };
    expect(
      await updateAdRewardOffer(
        "offer-uuid",
        { rewardPoints: 30, dailyLimit: 3, isActive: false, adUnitIdAndroid: ANDROID, adUnitIdIos: IOS },
        "operator-uuid",
      ),
    ).toEqual({ changed: true });
    const [[update, updateParams], [insert, insertParams]] = writes();
    expect(update).toMatch(/^UPDATE ad_reward_offers\s+SET reward_points = \?, daily_limit = \?, is_active = \?, ad_unit_id_android = \?, ad_unit_id_ios = \?/);
    expect(update).not.toMatch(/code =/);
    expect(updateParams).toEqual([30, 3, 0, ANDROID, IOS, 7]);
    expect(insert).toMatch(/INSERT INTO ad_reward_offer_changes[^]*previous_ad_unit_id_android, ad_unit_id_android, previous_ad_unit_id_ios,[^]*FROM users WHERE uuid = \?/);
    expect(insertParams).toEqual([7, 20, 30, 5, 3, 1, 0, null, ANDROID, IOS, IOS, "operator-uuid"]);
    expect(connection.query.mock.calls[0][0]).toMatch(/ad_unit_id_android AS adUnitIdAndroid[^]*FOR UPDATE$/);
    expect(connection.commit).toHaveBeenCalled();
  });

  it("saves a change that only links an ad unit", async () => {
    expect(
      await updateAdRewardOffer(
        "offer-uuid",
        { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: ANDROID, adUnitIdIos: null },
        "operator-uuid",
      ),
    ).toEqual({ changed: true });
    const [, [insert, insertParams]] = writes();
    expect(insert).toMatch(/ad_reward_offer_changes/);
    expect(insertParams).toEqual([7, 20, 20, 5, 5, 1, 1, null, ANDROID, null, null, "operator-uuid"]);
  });

  it("clears a unit by writing NULL", async () => {
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: ANDROID, adUnitIdIos: IOS };
    expect(
      await updateAdRewardOffer(
        "offer-uuid",
        { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: null, adUnitIdIos: IOS },
        "operator-uuid",
      ),
    ).toEqual({ changed: true });
    const [[, updateParams], [, insertParams]] = writes();
    expect(updateParams).toEqual([20, 5, 1, null, IOS, 7]);
    expect(insertParams).toEqual([7, 20, 20, 5, 5, 1, 1, ANDROID, null, IOS, IOS, "operator-uuid"]);
  });

  it("writes nothing when nothing changed (units included) or the offer is missing", async () => {
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: ANDROID, adUnitIdIos: IOS };
    const values = { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: ANDROID, adUnitIdIos: IOS };
    expect(await updateAdRewardOffer("offer-uuid", values, "operator-uuid")).toEqual({ changed: false });
    offerRow = undefined;
    expect((await updateAdRewardOffer("missing", values, "operator-uuid")).error).toBe("광고 보상을 찾지 못했어요.");
    expect(writes()).toHaveLength(0);
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it("rolls back the change when the log row cannot be written", async () => {
    loggedRows = 0;
    await expect(
      updateAdRewardOffer(
        "offer-uuid",
        { rewardPoints: 30, dailyLimit: 5, isActive: true, adUnitIdAndroid: ANDROID, adUnitIdIos: null },
        "gone",
      ),
    ).rejects.toThrow();
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
  });
});

describe("saveAdRewardOffer", () => {
  it("checks the operator first and returns field errors without touching the DB", async () => {
    expect(
      await saveAdRewardOffer("offer-uuid", { rewardPoints: "0", dailyLimit: "-1", isActive: true, adUnitIdAndroid: "nope", adUnitIdIos: "" }),
    ).toEqual({
      errors: {
        rewardPoints: "보상 포인트는 1~10,000 사이 정수로 입력해 주세요.",
        dailyLimit: "하루 횟수는 1~100 사이 정수로 입력해 주세요.",
        adUnitIdAndroid: "ca-app-pub-0000000000000000/0000000000 형식의 광고 단위 ID를 입력해 주세요.",
      },
    });
    expect(requireOperator).toHaveBeenCalled();
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("saves units as the signed-in operator and refreshes the page", async () => {
    expect(
      await saveAdRewardOffer("offer-uuid", {
        rewardPoints: "20",
        dailyLimit: "2",
        isActive: true,
        adUnitIdAndroid: ANDROID,
        adUnitIdIos: IOS,
      }),
    ).toEqual({ saved: true });
    const [[, updateParams], [, insertParams]] = writes();
    expect(updateParams).toEqual([20, 2, 1, ANDROID, IOS, 7]);
    expect(insertParams).toContain("operator-uuid");
    expect(refresh).toHaveBeenCalled();
  });

  it("reports an unchanged form, a missing offer, and DB failures as a message", async () => {
    const values = { rewardPoints: "20", dailyLimit: "5", isActive: true, adUnitIdAndroid: "", adUnitIdIos: "" };
    expect(await saveAdRewardOffer("offer-uuid", values)).toEqual({ message: "바뀐 값이 없어요." });
    offerRow = undefined;
    expect(await saveAdRewardOffer("missing", values)).toEqual({ message: "광고 보상을 찾지 못했어요." });
    expect(await saveAdRewardOffer(42, values)).toEqual({ message: "저장하지 못했어요. 잠시 후 다시 시도해 주세요." });
    offerRow = { id: 7, rewardPoints: 20, dailyLimit: 5, isActive: 1, adUnitIdAndroid: null, adUnitIdIos: null };
    loggedRows = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveAdRewardOffer("offer-uuid", { ...values, rewardPoints: "25" })).toEqual({
      message: "저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});
