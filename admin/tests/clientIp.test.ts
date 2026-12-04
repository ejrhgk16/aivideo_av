import { describe, expect, it } from "vitest";

import { UNTRUSTED_CLIENT, clientIp, parseTrustProxy } from "@/lib/clientIp";

function forwardedFor(value?: string) {
  return new Headers(value === undefined ? {} : { "x-forwarded-for": value });
}

describe("parseTrustProxy", () => {
  it.each([undefined, "", " ", "false", "FALSE", "0"])("trusts no proxy for %o", (value) => {
    expect(parseTrustProxy(value)).toBeNull();
  });

  it("refuses true, which would trust a client-controlled entry", () => {
    expect(() => parseTrustProxy("true")).toThrow(/TRUST_PROXY=true/);
    expect(() => parseTrustProxy(" TRUE ")).toThrow(/TRUST_PROXY=true/);
  });

  it.each(["10.0.0.0/33", "fe80::/129", "10.0.0.0/", "not-an-ip", "10.0.0.0/8/1", "10.0.0.0/x"])(
    "refuses an invalid address list %o",
    (value) => {
      expect(() => parseTrustProxy(value)).toThrow(/invalid address/);
    },
  );
});

describe("clientIp", () => {
  it("ignores X-Forwarded-For and X-Real-IP when no proxy is trusted", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.9", "x-real-ip": "198.51.100.9" });
    expect(clientIp(headers, parseTrustProxy(undefined))).toBe(UNTRUSTED_CLIENT);
  });

  it("takes the entry the trusted hop appended, not a spoofed left-most entry", () => {
    const oneHop = parseTrustProxy("1");
    expect(clientIp(forwardedFor("1.1.1.1, 203.0.113.7"), oneHop)).toBe("203.0.113.7");
    expect(clientIp(forwardedFor("203.0.113.7"), oneHop)).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "1.1.1.1", "x-forwarded-for": "203.0.113.7" }), oneHop)).toBe(
      "203.0.113.7",
    );
  });

  it("counts hops from the right and falls back to the left-most entry", () => {
    const twoHops = parseTrustProxy("2");
    expect(clientIp(forwardedFor("1.1.1.1, 203.0.113.7, 10.0.0.5"), twoHops)).toBe("203.0.113.7");
    expect(clientIp(forwardedFor("203.0.113.7"), twoHops)).toBe("203.0.113.7");
  });

  it("walks a proxy list from the right, skipping trusted addresses", () => {
    const list = parseTrustProxy("10.0.0.0/8, 192.0.2.1, loopback");
    expect(clientIp(forwardedFor("1.1.1.1, 203.0.113.7, 10.1.2.3, 192.0.2.1"), list)).toBe("203.0.113.7");
    expect(clientIp(forwardedFor("203.0.113.7, ::ffff:10.1.2.3"), list)).toBe("203.0.113.7");
    expect(clientIp(forwardedFor("::FFFF:203.0.113.7"), list)).toBe("203.0.113.7");
    expect(clientIp(forwardedFor("10.0.0.9, 127.0.0.1"), list)).toBe("10.0.0.9");
  });

  it("matches IPv6 subnets and named ranges", () => {
    const list = parseTrustProxy("uniquelocal");
    expect(clientIp(forwardedFor("2001:db8::1, fd00::1, 172.16.0.1"), list)).toBe("2001:db8::1");
  });

  it("shares one key when a trusted proxy sent no X-Forwarded-For", () => {
    expect(clientIp(forwardedFor(), parseTrustProxy("1"))).toBe(UNTRUSTED_CLIENT);
    expect(clientIp(forwardedFor(" , "), parseTrustProxy("loopback"))).toBe(UNTRUSTED_CLIENT);
  });
});
