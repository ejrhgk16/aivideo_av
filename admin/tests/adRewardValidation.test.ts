import { describe, expect, it } from "vitest";

import { missingAdUnitPlatforms, readAdRewardOfferInput, readAdUnitId } from "@/lib/adRewardValidation";

const unit = "ca-app-pub-3940256099942544/5224354917";
const base = { rewardPoints: "20", dailyLimit: "5", isActive: true };

describe("readAdUnitId", () => {
  it("trims a rewarded ad unit id and keeps it", () => {
    expect(readAdUnitId(`  ${unit} `, "adUnitIdAndroid")).toEqual({ value: unit });
  });

  it.each(["", "   ", undefined, null])("treats %j as no unit (NULL)", (value) => {
    expect(readAdUnitId(value, "adUnitIdIos")).toEqual({ value: null });
  });

  it("refuses an app id (~) with a message that names the right id", () => {
    expect(readAdUnitId("ca-app-pub-3940256099942544~3347511713", "adUnitIdAndroid")).toEqual({
      error: "Android 광고 단위에 앱 ID(ca-app-pub-…~…)가 아니라 보상형 광고 단위 ID(ca-app-pub-…/…)를 넣어 주세요.",
    });
  });

  it.each([
    "ca-app-pub-3940256099942544",
    "5224354917",
    "ca-app-pub-abc/123",
    "ca-app-pub-123/",
    "ca-app-pub-123/456/789",
    "ca-app-pub-123 /456",
  ])("refuses %j that is not ca-app-pub-<digits>/<digits>", (value) => {
    expect(readAdUnitId(value, "adUnitIdIos")).toEqual({ error: "iOS 광고 단위는 ca-app-pub-숫자/숫자 형식이에요." });
  });

  it("allows exactly 100 characters and refuses 101 (VARCHAR(100))", () => {
    const withLength = (length: number) => `ca-app-pub-1/${"1".repeat(length - "ca-app-pub-1/".length)}`;
    expect(readAdUnitId(withLength(100), "adUnitIdAndroid")).toEqual({ value: withLength(100) });
    expect(readAdUnitId(withLength(101), "adUnitIdAndroid")).toEqual({ error: "Android 광고 단위는 100자 이하로 입력해 주세요." });
  });

  it("refuses a value that is not a string", () => {
    expect(readAdUnitId(42, "adUnitIdAndroid")).toHaveProperty("error");
  });
});

describe("readAdRewardOfferInput with ad units", () => {
  it("returns both units, NULL for an empty platform", () => {
    expect(readAdRewardOfferInput({ ...base, adUnitIdAndroid: unit, adUnitIdIos: " " })).toEqual({
      values: { rewardPoints: 20, dailyLimit: 5, isActive: true, adUnitIdAndroid: unit, adUnitIdIos: null },
    });
  });

  it("reports unit errors per field together with number errors", () => {
    expect(readAdRewardOfferInput({ ...base, rewardPoints: "0", adUnitIdAndroid: "x", adUnitIdIos: "ca-app-pub-1~2" })).toEqual({
      errors: {
        rewardPoints: "보상 포인트는 1~10,000 사이 정수로 입력해 주세요.",
        adUnitIdAndroid: "Android 광고 단위는 ca-app-pub-숫자/숫자 형식이에요.",
        adUnitIdIos: "iOS 광고 단위에 앱 ID(ca-app-pub-…~…)가 아니라 보상형 광고 단위 ID(ca-app-pub-…/…)를 넣어 주세요.",
      },
    });
  });
});

describe("missingAdUnitPlatforms", () => {
  it("lists the platforms without a unit only while the offer is active", () => {
    expect(missingAdUnitPlatforms({ isActive: true, adUnitIdAndroid: unit, adUnitIdIos: "  " })).toEqual(["iOS"]);
    expect(missingAdUnitPlatforms({ isActive: true, adUnitIdAndroid: "", adUnitIdIos: "" })).toEqual(["Android", "iOS"]);
    expect(missingAdUnitPlatforms({ isActive: false, adUnitIdAndroid: "", adUnitIdIos: "" })).toEqual([]);
    expect(missingAdUnitPlatforms({ isActive: true, adUnitIdAndroid: unit, adUnitIdIos: unit })).toEqual([]);
  });
});
