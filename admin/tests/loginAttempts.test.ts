import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoginAttemptLimiter, readLoginLimits } from "@/lib/loginAttempts";

const WINDOW_MS = 900_000;
const limits = { maxFailures: 5, ipMaxFailures: 20, windowMs: WINDOW_MS };

function fail(limiter: LoginAttemptLimiter, ip: string, loginId: string, times: number, now = 0) {
  for (let index = 0; index < times; index += 1) limiter.recordAttempt(ip, loginId, now);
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
    expect(limiter.retryAfterSeconds("ip-a", "operator", 1000)).toBe(0);
    fail(limiter, "ip-a", " Operator ", 1);
    expect(limiter.retryAfterSeconds("ip-a", "operator", 1000)).toBe(899);
    expect(limiter.retryAfterSeconds("ip-a", "other", 1000)).toBe(0);
    expect(limiter.retryAfterSeconds("ip-b", "operator", 1000)).toBe(0);
    expect(limiter.retryAfterSeconds("ip-a", "operator", WINDOW_MS)).toBe(0);
  });

  it("starts a new window after expiry", () => {
    const limiter = new LoginAttemptLimiter(limits);
    fail(limiter, "ip-a", "operator", 4);
    fail(limiter, "ip-a", "operator", 1, WINDOW_MS);
    expect(limiter.retryAfterSeconds("ip-a", "operator", WINDOW_MS)).toBe(0);
  });

  it("resets the IP + loginId counter on success and does not count it against the IP", () => {
    const limiter = new LoginAttemptLimiter({ ...limits, ipMaxFailures: 10 });
    fail(limiter, "ip-a", "operator", 5);
    limiter.recordSuccess("ip-a", "operator");
    fail(limiter, "ip-a", "operator", 4);
    expect(limiter.retryAfterSeconds("ip-a", "operator", 0)).toBe(0);
    fail(limiter, "ip-a", "other", 1);
    expect(limiter.retryAfterSeconds("ip-a", "operator", 0)).toBe(0);
    fail(limiter, "ip-a", "other", 1);
    expect(limiter.retryAfterSeconds("ip-a", "operator", 0)).toBe(900);
  });

  it("limits every loginId from an IP after the IP-wide maximum", () => {
    const limiter = new LoginAttemptLimiter(limits);
    for (let index = 0; index < 20; index += 1) limiter.recordAttempt("ip-a", `user-${index}`, 0);
    expect(limiter.retryAfterSeconds("ip-a", "new-user", 0)).toBe(900);
    expect(limiter.retryAfterSeconds("ip-b", "new-user", 0)).toBe(0);
  });

  it("cancels an attempt that was not a credential failure", () => {
    const limiter = new LoginAttemptLimiter(limits);
    fail(limiter, "ip-a", "operator", 5);
    limiter.cancelAttempt("ip-a", "operator");
    expect(limiter.retryAfterSeconds("ip-a", "operator", 0)).toBe(0);
  });
});

const signIn = vi.fn();
const requestHeaders = { value: new Headers() };

vi.mock("@/lib/auth", () => ({ signIn }));
vi.mock("next/headers", () => ({ headers: async () => requestHeaders.value }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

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
    signIn.mockReset();
    requestHeaders.value = new Headers({ "x-forwarded-for": "203.0.113.7" });
    process.env.TRUST_PROXY = "1";
    delete process.env.LOGIN_MAX_FAILURES;
    delete process.env.LOGIN_IP_MAX_FAILURES;
  });

  it("refuses before checking the password once the limit is reached, with the wait time", async () => {
    const login = await loadLogin();
    signIn.mockResolvedValue(false);
    for (let index = 0; index < 5; index += 1) {
      await expect(login(initial, form("operator", "wrong-password-123"))).resolves.toEqual({
        loginId: "operator",
        error: "아이디 또는 비밀번호가 맞지 않아요.",
      });
    }
    signIn.mockClear();
    signIn.mockResolvedValue(true);
    const limited = await login(initial, form("operator", "right-password-123"));
    expect(limited.error).toBe("로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요.");
    expect(signIn).not.toHaveBeenCalled();

    await login(initial, form("another", "right-password-123"));
    expect(signIn).toHaveBeenCalledWith("another", "right-password-123");
  });

  it("keys the limit by the trusted client IP, so a spoofed left-most entry does not escape it", async () => {
    const login = await loadLogin();
    signIn.mockResolvedValue(false);
    for (let index = 0; index < 5; index += 1) {
      requestHeaders.value = new Headers({ "x-forwarded-for": `198.51.100.${index}, 203.0.113.7` });
      await login(initial, form("operator", "wrong-password-123"));
    }
    signIn.mockClear();
    await login(initial, form("operator", "wrong-password-123"));
    expect(signIn).not.toHaveBeenCalled();

    requestHeaders.value = new Headers({ "x-forwarded-for": "203.0.113.8" });
    await login(initial, form("operator", "wrong-password-123"));
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it("shares one limit for every client when no proxy is trusted", async () => {
    delete process.env.TRUST_PROXY;
    process.env.LOGIN_IP_MAX_FAILURES = "2";
    const login = await loadLogin();
    signIn.mockResolvedValue(false);
    requestHeaders.value = new Headers({ "x-forwarded-for": "198.51.100.1" });
    await login(initial, form("a", "wrong-password-123"));
    requestHeaders.value = new Headers({ "x-forwarded-for": "198.51.100.2" });
    await login(initial, form("b", "wrong-password-123"));
    signIn.mockClear();
    const limited = await login(initial, form("c", "wrong-password-123"));
    expect(limited.error).toMatch(/로그인 시도가 너무 많아요/);
    expect(signIn).not.toHaveBeenCalled();
  });

  it("does not count a server error, empty input, or an over-long id", async () => {
    process.env.LOGIN_MAX_FAILURES = "1";
    const login = await loadLogin();
    signIn.mockRejectedValueOnce(new Error("db down"));
    await expect(login(initial, form("operator", "right-password-123"))).rejects.toThrow("db down");
    await login(initial, form("operator", ""));
    await expect(login(initial, form("x".repeat(101), "right-password-123"))).resolves.toEqual({
      loginId: "x".repeat(101),
      error: "아이디 또는 비밀번호가 맞지 않아요.",
    });
    signIn.mockResolvedValue(true);
    await login(initial, form("operator", "right-password-123"));
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it("refuses TRUST_PROXY=true on first use", async () => {
    process.env.TRUST_PROXY = "true";
    const login = await loadLogin();
    await expect(login(initial, form("operator", "right-password-123"))).rejects.toThrow(/TRUST_PROXY=true/);
    expect(signIn).not.toHaveBeenCalled();
  });
});
