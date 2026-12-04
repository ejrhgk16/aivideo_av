import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LoginAttemptLimiter, readLoginLimits } from "@/lib/loginAttempts";

const WINDOW_MS = 900_000;
const limits = { maxFailures: 5, ipMaxFailures: 20, windowMs: WINDOW_MS };

function fail(limiter: LoginAttemptLimiter, ip: string, loginId: string, times: number, now = 0) {
  for (let index = 0; index < times; index += 1) expect(limiter.reserveAttempt(ip, loginId, now)).toBe(0);
}

describe("readLoginLimits", () => {
  it("uses the backend defaults and accepts overrides", () => {
    expect(readLoginLimits({})).toEqual(limits);
    expect(readLoginLimits({ LOGIN_MAX_FAILURES: "3", LOGIN_IP_MAX_FAILURES: " ", LOGIN_FAILURE_WINDOW_SECONDS: "60" }))
      .toEqual({ maxFailures: 3, ipMaxFailures: 20, windowMs: 60_000 });
  });

  it.each(["0", "-1", "1.5", "abc"])("refuses %o", (value) => {
    expect(() => readLoginLimits({ LOGIN_MAX_FAILURES: value })).toThrow(/LOGIN_MAX_FAILURES/);
  });
});

describe("LoginAttemptLimiter", () => {
  it("limits an IP + loginId after the maximum failures until the window ends", () => {
    const limiter = new LoginAttemptLimiter(limits);
    fail(limiter, "ip-a", "operator", 4);
    fail(limiter, "ip-a", " Operator ", 1, 1000);
    expect(limiter.reserveAttempt("ip-a", "operator", 1000)).toBe(899);
    expect(limiter.reserveAttempt("ip-a", "other", 1000)).toBe(0);
    expect(limiter.reserveAttempt("ip-b", "operator", 1000)).toBe(0);
    expect(limiter.reserveAttempt("ip-a", "operator", WINDOW_MS)).toBe(0);
  });

  it("does not count a refused attempt", () => {
    const limiter = new LoginAttemptLimiter({ ...limits, ipMaxFailures: 6 });
    fail(limiter, "ip-a", "operator", 5);
    for (let index = 0; index < 3; index += 1) expect(limiter.reserveAttempt("ip-a", "operator", 0)).toBe(900);
    expect(limiter.reserveAttempt("ip-a", "other", 0)).toBe(0);
  });

  it("resets the IP + loginId counter on success and does not count it against the IP", () => {
    const limiter = new LoginAttemptLimiter({ ...limits, ipMaxFailures: 10 });
    fail(limiter, "ip-a", "operator", 4);
    fail(limiter, "ip-a", "operator", 1);
    limiter.recordSuccess("ip-a", "operator");
    fail(limiter, "ip-a", "operator", 5);
    expect(limiter.reserveAttempt("ip-a", "operator", 0)).toBe(900);
    // 4 + 5 failures; the success is not one of them, so the IP still has one attempt left.
    expect(limiter.reserveAttempt("ip-a", "other", 0)).toBe(0);
  });

  it("limits every loginId from an IP after the IP-wide maximum", () => {
    const limiter = new LoginAttemptLimiter(limits);
    for (let index = 0; index < 20; index += 1) fail(limiter, "ip-a", `user-${index}`, 1);
    expect(limiter.reserveAttempt("ip-a", "new-user", 0)).toBe(900);
    expect(limiter.reserveAttempt("ip-b", "new-user", 0)).toBe(0);
  });

  it("cancels an attempt that was not a credential failure", () => {
    const limiter = new LoginAttemptLimiter(limits);
    fail(limiter, "ip-a", "operator", 5);
    limiter.cancelAttempt("ip-a", "operator");
    expect(limiter.reserveAttempt("ip-a", "operator", 0)).toBe(0);
  });
});

// The login action with the real signIn (src/lib/auth.ts); only the DB, password hash and request are faked.
const query = vi.fn();
const requestHeaders = { value: new Headers() };

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { query } }));
vi.mock("@/lib/password", () => ({
  verifyPassword: async (password: string, stored: string | null) => stored === `hash:${password}`,
}));
vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.value,
  cookies: async () => ({ set: vi.fn(), get: vi.fn(), delete: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const RIGHT = "right-password-123";
const WRONG = "wrong-password-123";
const FAILED = "아이디 또는 비밀번호가 맞지 않아요.";

/** Fresh module state per test, so each starts with empty counters. */
async function loadLogin() {
  vi.resetModules();
  return (await import("@/app/login/actions")).login;
}

function form(loginId: string, password: string) {
  const data = new FormData();
  data.set("loginId", loginId);
  data.set("password", password);
  return data;
}

const initial = { loginId: "", error: null };

describe("login action", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    query.mockReset();
    query.mockResolvedValue([[{ uuid: "operator-uuid", password: `hash:${RIGHT}` }]]);
    requestHeaders.value = new Headers({ "x-forwarded-for": "203.0.113.7" });
    process.env.ADMIN_TRUST_PROXY = "1";
    process.env.ADMIN_SESSION_SECRET = "test-secret-that-is-at-least-32-chars";
    delete process.env.LOGIN_MAX_FAILURES;
    delete process.env.LOGIN_IP_MAX_FAILURES;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("locks the 6th attempt before checking the password, shows minutes and seconds, and unlocks after 15 minutes", async () => {
    const login = await loadLogin();
    for (let index = 0; index < 5; index += 1) {
      await expect(login(initial, form("operator", WRONG))).resolves.toEqual({ loginId: "operator", error: FAILED });
    }
    query.mockClear();

    await expect(login(initial, form("operator", RIGHT))).resolves.toEqual({
      loginId: "operator",
      error: "로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요.",
    });
    vi.advanceTimersByTime(28_000);
    expect((await login(initial, form("operator", RIGHT))).error).toBe(
      "로그인 시도가 너무 많아요. 14분 32초 뒤에 다시 시도해 주세요.",
    );
    vi.advanceTimersByTime(14 * 60_000);
    expect((await login(initial, form("operator", RIGHT))).error).toBe(
      "로그인 시도가 너무 많아요. 32초 뒤에 다시 시도해 주세요.",
    );
    expect(query).not.toHaveBeenCalled();

    await login(initial, form("another", RIGHT));
    expect(query).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(32_000);
    await expect(login(initial, form("operator", RIGHT))).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("clears the IP + loginId count on success", async () => {
    const login = await loadLogin();
    for (let index = 0; index < 4; index += 1) await login(initial, form("operator", WRONG));
    await expect(login(initial, form("operator", RIGHT))).resolves.toBeUndefined();
    for (let index = 0; index < 5; index += 1) {
      expect((await login(initial, form("operator", WRONG))).error).toBe(FAILED);
    }
    expect((await login(initial, form("operator", WRONG))).error).toMatch(/로그인 시도가 너무 많아요/);
  });

  it("counts a password shorter than the operator minimum as a failure, without querying the DB", async () => {
    const login = await loadLogin();
    for (let index = 0; index < 5; index += 1) expect((await login(initial, form("operator", "short"))).error).toBe(FAILED);
    expect((await login(initial, form("operator", RIGHT))).error).toMatch(/로그인 시도가 너무 많아요/);
    expect(query).not.toHaveBeenCalled();
  });

  it("gives the attempt back when the DB fails, so outages do not lock operators out", async () => {
    const login = await loadLogin();
    query.mockRejectedValue(new Error("db down"));
    for (let index = 0; index < 6; index += 1) {
      await expect(login(initial, form("operator", RIGHT))).rejects.toThrow("db down");
    }
    query.mockResolvedValue([[{ uuid: "operator-uuid", password: `hash:${RIGHT}` }]]);
    await expect(login(initial, form("operator", RIGHT))).resolves.toBeUndefined();
  });

  it("limits all ids from one IP after 20 failures", async () => {
    const login = await loadLogin();
    for (let index = 0; index < 20; index += 1) await login(initial, form(`user-${index}`, WRONG));
    expect((await login(initial, form("operator", RIGHT))).error).toMatch(/로그인 시도가 너무 많아요/);
    requestHeaders.value = new Headers({ "x-forwarded-for": "203.0.113.8" });
    await expect(login(initial, form("operator", RIGHT))).resolves.toBeUndefined();
  });

  it("keys the limit by the trusted client IP, so a spoofed left-most entry does not escape it", async () => {
    const login = await loadLogin();
    for (let index = 0; index < 5; index += 1) {
      requestHeaders.value = new Headers({ "x-forwarded-for": `198.51.100.${index}, 203.0.113.7` });
      await login(initial, form("operator", WRONG));
    }
    expect((await login(initial, form("operator", RIGHT))).error).toMatch(/로그인 시도가 너무 많아요/);

    requestHeaders.value = new Headers({ "x-forwarded-for": "203.0.113.8" });
    await expect(login(initial, form("operator", RIGHT))).resolves.toBeUndefined();
  });

  it("shares one limit for every client when ADMIN_TRUST_PROXY is unset (local development)", async () => {
    delete process.env.ADMIN_TRUST_PROXY;
    process.env.LOGIN_IP_MAX_FAILURES = "2";
    const login = await loadLogin();
    requestHeaders.value = new Headers({ "x-forwarded-for": "198.51.100.1" });
    await login(initial, form("a", WRONG));
    requestHeaders.value = new Headers({ "x-forwarded-for": "198.51.100.2" });
    await login(initial, form("b", WRONG));
    expect((await login(initial, form("c", RIGHT))).error).toMatch(/로그인 시도가 너무 많아요/);
  });

  it("does not count empty input or an over-long id", async () => {
    process.env.LOGIN_MAX_FAILURES = "1";
    const login = await loadLogin();
    await login(initial, form("operator", ""));
    await expect(login(initial, form("x".repeat(101), RIGHT))).resolves.toEqual({ loginId: "x".repeat(101), error: FAILED });
    expect(query).not.toHaveBeenCalled();
    await expect(login(initial, form("operator", RIGHT))).resolves.toBeUndefined();
  });

  it("refuses ADMIN_TRUST_PROXY=true on first use", async () => {
    process.env.ADMIN_TRUST_PROXY = "true";
    const login = await loadLogin();
    await expect(login(initial, form("operator", RIGHT))).rejects.toThrow(/ADMIN_TRUST_PROXY=true/);
    expect(query).not.toHaveBeenCalled();
  });

  it("ignores the backend's TRUST_PROXY name", async () => {
    delete process.env.ADMIN_TRUST_PROXY;
    process.env.TRUST_PROXY = "1";
    process.env.LOGIN_IP_MAX_FAILURES = "1";
    const login = await loadLogin();
    await login(initial, form("a", WRONG));
    requestHeaders.value = new Headers({ "x-forwarded-for": "203.0.113.8" });
    expect((await login(initial, form("b", RIGHT))).error).toMatch(/로그인 시도가 너무 많아요/);
    delete process.env.TRUST_PROXY;
  });
});
