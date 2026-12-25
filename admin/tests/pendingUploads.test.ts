import { beforeEach, describe, expect, it } from "vitest";

import { forgetPlan, rememberPlan, takeExpiredPlans } from "@/lib/pendingUploads";

function memory() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
}

let storage: ReturnType<typeof memory>;

beforeEach(() => {
  storage = memory();
});

describe("pending upload plans", () => {
  it("keeps the plans this browser made and drops one that was saved", () => {
    rememberPlan(storage, { token: "a", exp: 100 });
    forgetPlan(storage, "a");
    rememberPlan(storage, { token: "b", exp: 200 });
    expect(JSON.parse(storage.store.get("admin.uploadPlans") ?? "[]")).toEqual([{ token: "b", exp: 200 }]);
  });

  it("hands back the expired plans once and keeps the rest", () => {
    rememberPlan(storage, { token: "old", exp: 100 });
    rememberPlan(storage, { token: "new", exp: 300 });
    expect(takeExpiredPlans(storage, 100)).toEqual([{ token: "old", exp: 100 }]);
    expect(takeExpiredPlans(storage, 100)).toEqual([]);
    expect(JSON.parse(storage.store.get("admin.uploadPlans") ?? "[]")).toEqual([{ token: "new", exp: 300 }]);
  });

  it("replaces a token seen again instead of storing it twice", () => {
    rememberPlan(storage, { token: "a", exp: 100 });
    rememberPlan(storage, { token: "a", exp: 200 });
    expect(takeExpiredPlans(storage, 0)).toEqual([]);
    expect(JSON.parse(storage.store.get("admin.uploadPlans") ?? "[]")).toEqual([{ token: "a", exp: 200 }]);
  });

  it("ignores an unreadable list and keeps only the newest plans", () => {
    storage.setItem("admin.uploadPlans", "{not json");
    expect(takeExpiredPlans(storage, 0)).toEqual([]);
    for (let index = 0; index < 25; index += 1) rememberPlan(storage, { token: `t${index}`, exp: 1000 + index });
    const stored = JSON.parse(storage.store.get("admin.uploadPlans") ?? "[]") as { token: string }[];
    expect(stored).toHaveLength(20);
    expect(stored[0].token).toBe("t5");
  });
});
