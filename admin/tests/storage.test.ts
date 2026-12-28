import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { PUT_URL_EXPIRES_IN_SECONDS, s3Storage } = await import("@/lib/storage");

beforeEach(() => {
  // Fake credentials: presigning is local, so nothing reaches AWS.
  vi.stubEnv("AWS_REGION", "ap-northeast-2");
  vi.stubEnv("S3_BUCKET", "test-bucket");
  vi.stubEnv("AWS_ENDPOINT_URL", "");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIATESTTESTTESTTEST");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-secret");
});

describe("s3Storage.createPutUrl", () => {
  it("signs a short-lived PUT pinned to the key, Content-Type and size, without a checksum S3 would reject", async () => {
    const url = new URL(await s3Storage.createPutUrl("dramas/d/episodes/e/videos/v.mp4", "video/mp4", 1234));
    expect(url.host).toBe("test-bucket.s3.ap-northeast-2.amazonaws.com");
    expect(url.pathname).toBe("/dramas/d/episodes/e/videos/v.mp4");
    expect(url.searchParams.get("X-Amz-Expires")).toBe(String(PUT_URL_EXPIRES_IN_SECONDS));
    expect(PUT_URL_EXPIRES_IN_SECONDS).toBeGreaterThanOrEqual(300);
    expect(PUT_URL_EXPIRES_IN_SECONDS).toBeLessThanOrEqual(600);
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(["content-length", "content-type", "host"]);
    expect([...url.searchParams.keys()].filter((key) => /checksum/i.test(key))).toEqual([]);
  });

  it("supports custom S3-compatible endpoints via AWS_ENDPOINT_URL", async () => {
    vi.stubEnv("AWS_REGION", "auto");
    vi.stubEnv("AWS_ENDPOINT_URL", "https://t3.storageapi.dev");
    const url = new URL(await s3Storage.createPutUrl("dramas/d/images/poster/p.webp", "image/webp", 512));
    expect(url.host).toBe("test-bucket.t3.storageapi.dev");
    expect(url.pathname).toBe("/dramas/d/images/poster/p.webp");
    expect([...url.searchParams.keys()].filter((key) => /checksum/i.test(key))).toEqual([]);
  });

  it("names the missing setting", async () => {
    vi.stubEnv("S3_BUCKET", "");
    await expect(s3Storage.createPutUrl("k", "video/mp4", 1)).rejects.toThrow("S3_BUCKET is not set");
  });
});
