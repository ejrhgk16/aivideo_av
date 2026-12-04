import { describe, expect, it } from "vitest";

import { createPlanToken, readPlanToken, uploadOrder, type UploadPlan } from "@/lib/uploadPlan";

const SECRET = "test-secret-that-is-at-least-32-chars";
const plan: UploadPlan = {
  exp: 2_000,
  newProject: null,
  dramaUuid: "drama-1",
  episode: { uuid: "episode-1", number: 2, title: "둘", durationMs: 1000, pricePoints: 20 },
  releaseAt: "2026-12-04T09:00:00.000Z",
  files: [{ field: "video", uuid: "video-1", key: "dramas/drama-1/episodes/episode-1/videos/video-1.mp4", contentType: "video/mp4", size: 10 }],
};

describe("uploadOrder", () => {
  const file = (field: "poster" | "video" | "cover") => ({ field, uuid: field, key: field, contentType: "x", size: 1 });

  it("puts the small images first and the video last", () => {
    expect(uploadOrder([file("poster"), file("video"), file("cover")]).map((item) => item.field)).toEqual([
      "poster",
      "cover",
      "video",
    ]);
    expect(uploadOrder([file("video"), file("cover")]).map((item) => item.field)).toEqual(["cover", "video"]);
  });

  it("leaves the given list alone", () => {
    const files = [file("video"), file("poster")];
    uploadOrder(files);
    expect(files.map((item) => item.field)).toEqual(["video", "poster"]);
  });
});

describe("upload plan token", () => {
  it("returns the signed plan until it expires", () => {
    const token = createPlanToken(plan, SECRET);
    expect(readPlanToken(token, SECRET, 1_999)).toEqual(plan);
    expect(readPlanToken(token, SECRET, 2_000)).toBeNull();
    // Cleanup reads the plan after it expired; a forged token is still rejected.
    expect(readPlanToken(token, SECRET, 2_001, { allowExpired: true })).toEqual(plan);
    expect(readPlanToken(token, `${SECRET}x`, 2_001, { allowExpired: true })).toBeNull();
  });

  it("rejects a changed plan, another secret and malformed tokens", () => {
    const token = createPlanToken(plan, SECRET);
    const [, signature] = token.split(".");
    const changed = Buffer.from(JSON.stringify({ ...plan, dramaUuid: "other" })).toString("base64url");
    expect(readPlanToken(`${changed}.${signature}`, SECRET, 0)).toBeNull();
    expect(readPlanToken(token, `${SECRET}x`, 0)).toBeNull();
    for (const bad of [undefined, 5, "", "a.b.c", "nodot"]) expect(readPlanToken(bad, SECRET, 0)).toBeNull();
  });
});
