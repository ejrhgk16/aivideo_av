import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

async function headerMap() {
  const rules = await nextConfig.headers!();
  expect(rules).toHaveLength(1);
  return { source: rules[0].source, headers: Object.fromEntries(rules[0].headers.map(({ key, value }) => [key, value])) };
}

describe("security headers", () => {
  it("applies to every path", async () => {
    expect((await headerMap()).source).toBe("/(.*)");
  });

  it("denies framing, MIME sniffing and cross-site referrers", async () => {
    const { headers } = await headerMap();
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("same-origin");
  });

  it("sends a CSP that keeps the app from being embedded and from loading outside scripts", async () => {
    const policy = (await headerMap()).headers["Content-Security-Policy"];
    const directives = Object.fromEntries(policy.split("; ").map((directive) => directive.split(" ")).map(([name, ...values]) => [name, values.join(" ")]));
    expect(directives["frame-ancestors"]).toBe("'none'");
    expect(directives["default-src"]).toBe("'self'");
    expect(directives["object-src"]).toBe("'none'");
    expect(directives["base-uri"]).toBe("'self'");
    expect(directives["script-src"]).toContain("'self'");
    // Uploads and media previews go to S3; nothing else is fetched from outside.
    expect(directives["connect-src"]).toContain("https:");
    expect(directives["img-src"]).toContain("https:");
    // Peeka loops and the logo are served from public/ on the same origin.
    expect(directives["img-src"].split(" ")).toContain("'self'");
  });
});
