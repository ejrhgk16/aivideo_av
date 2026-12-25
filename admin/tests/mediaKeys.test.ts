import { describe, expect, it } from "vitest";

import { episodeCoverKey, episodeVideoKey, posterKey } from "@/lib/mediaKeys";

// The same expectations as back/test/unit/content/mediaStorage.spec.ts, which owns the key rules.
describe("media keys", () => {
  it("builds the keys back/src/content/mediaStorage.ts builds", () => {
    expect(posterKey("drama-1", "image-1")).toBe("dramas/drama-1/images/poster/image-1.webp");
    expect(episodeCoverKey("drama-1", "episode-1", "image-3")).toBe("dramas/drama-1/episodes/episode-1/images/image-3.webp");
    expect(episodeVideoKey("drama-1", "episode-1", "video-2")).toBe("dramas/drama-1/episodes/episode-1/videos/video-2.mp4");
  });
});
