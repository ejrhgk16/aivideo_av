import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ObjectStorage } from "@/lib/storage";
import type { UploadPlan } from "@/lib/uploadPlan";
import type { UploadInput } from "@/lib/uploadValidation";

type Handler = (sql: string, params: unknown[]) => unknown;
let dbHandler: Handler;
let connectionHandler: Handler;
const connection = {
  query: vi.fn((sql: string, params: unknown[]) => Promise.resolve(connectionHandler(sql, params))),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};
const db = {
  query: vi.fn((sql: string, params: unknown[]) => Promise.resolve(dbHandler(sql, params))),
  getConnection: vi.fn(async () => connection),
};
const getProject = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/catalog", () => ({ getProject, listProjects: vi.fn() }));

const { discardExpiredUpload, discardUpload, finalizeUpload, planUpload } = await import("@/lib/upload");

const NOW = new Date("2026-12-03T03:00:00Z");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const input: UploadInput = {
  mode: "new",
  projectTitle: " 마지막 신호 ",
  companyUuid: "company-uuid",
  genreId: "1",
  description: "소개",
  poster: { name: "poster.webp", type: "image/webp", size: 2000 },
  projectUuid: "",
  episodeNumber: "1",
  campaignTitle: "첫 신호",
  video: { name: "ep1.mp4", type: "video/mp4", size: 3_000_000 },
  durationMs: "95000",
  cover: { name: "cover.webp", type: "", size: 1000 },
  price: "0",
  releaseAt: "2026-12-04 18:00",
};

function storage(objects: Record<string, { size: number; contentType: string }> = {}): ObjectStorage & {
  remove: ReturnType<typeof vi.fn>;
} {
  return {
    createPutUrl: vi.fn(),
    head: vi.fn(async (key: string) => objects[key] ?? null),
    remove: vi.fn(async () => {}),
  };
}

/** Storage holding exactly what the plan expects. */
const uploaded = (plan: UploadPlan) =>
  storage(Object.fromEntries(plan.files.map((file) => [file.key, { size: file.size, contentType: file.contentType }])));

const refsFound: Handler = (sql) => (sql.includes("production_companies") || sql.includes("FROM genres") ? [[{ id: 3 }]] : [[]]);

async function newPlan() {
  dbHandler = refsFound;
  const result = await planUpload(input, NOW);
  if (!("plan" in result)) throw new Error("expected a plan");
  return result.plan;
}

beforeEach(() => {
  vi.clearAllMocks();
  dbHandler = () => [[]];
  connectionHandler = refsFound;
});

describe("planUpload", () => {
  it("plans new UUIDs and the mediaStorage keys for a new project", async () => {
    const plan = await newPlan();
    expect(plan.dramaUuid).toMatch(UUID);
    expect(plan.episode).toMatchObject({ uuid: expect.stringMatching(UUID), number: 1, title: "첫 신호", durationMs: 95000 });
    expect(plan.newProject?.title).toBe("마지막 신호");
    expect(plan.releaseAt).toBe("2026-12-04T09:00:00.000Z");
    const [poster, video, cover] = plan.files;
    expect(poster).toMatchObject({ field: "poster", contentType: "image/webp", size: 2000 });
    expect(poster.key).toBe(`dramas/${plan.dramaUuid}/images/poster/${poster.uuid}.webp`);
    expect(video).toMatchObject({ field: "video", contentType: "video/mp4", size: 3_000_000 });
    expect(video.key).toBe(`dramas/${plan.dramaUuid}/episodes/${plan.episode.uuid}/videos/${video.uuid}.mp4`);
    // The browser reported no type; the object is still stored as image/webp.
    expect(cover).toMatchObject({ field: "cover", contentType: "image/webp" });
    expect(cover.key).toBe(`dramas/${plan.dramaUuid}/episodes/${plan.episode.uuid}/images/${cover.uuid}.webp`);
  });

  it("uses the existing project's UUID and skips the poster when adding a campaign", async () => {
    getProject.mockResolvedValue({ uuid: "existing-drama", campaigns: [{ episodeNumber: 1 }] });
    const result = await planUpload({ ...input, mode: "existing", projectUuid: "existing-drama", episodeNumber: "2" }, NOW);
    if (!("plan" in result)) throw new Error("expected a plan");
    expect(result.plan.dramaUuid).toBe("existing-drama");
    expect(result.plan.newProject).toBeNull();
    expect(result.plan.files.map((file) => file.field)).toEqual(["video", "cover"]);
  });

  it("returns field errors before anything is uploaded", async () => {
    dbHandler = () => [[]];
    expect(await planUpload(input, NOW)).toEqual({
      errors: { company: "선택한 제작사를 쓸 수 없어요. 다시 선택해 주세요.", genre: "선택한 장르를 찾지 못했어요. 다시 선택해 주세요." },
    });
    expect(await planUpload({ ...input, video: { ...input.video!, name: "ep1.mov" } }, NOW)).toEqual({
      errors: { video: "영상은 MP4(.mp4) 파일만 올릴 수 있어요." },
    });
    getProject.mockResolvedValue(null);
    expect(await planUpload({ ...input, mode: "existing", projectUuid: "gone" }, NOW)).toEqual({
      errors: { project: "선택한 프로젝트를 찾지 못했어요. 다시 선택해 주세요." },
    });
  });
});

describe("finalizeUpload", () => {
  it("saves the drama, episode, FULL video and images in one transaction", async () => {
    const plan = await newPlan();
    const inserted: Record<string, unknown[]> = {};
    connectionHandler = (sql, params) => {
      const table = sql.match(/INSERT INTO (\w+)/)?.[1];
      if (table) {
        inserted[table === "content_images" ? `${table}:${params[3]}` : table] = params;
        return [{ insertId: table === "dramas" ? 7 : 9 }];
      }
      return refsFound(sql, params);
    };
    const files = uploaded(plan);
    expect(await finalizeUpload(plan, files, NOW)).toEqual({ project: { uuid: plan.dramaUuid, title: "마지막 신호" } });

    const [poster, video, cover] = plan.files;
    expect(inserted.dramas).toEqual([plan.dramaUuid, 3, plan.dramaUuid, "마지막 신호", "소개", "소개", new Date(plan.releaseAt)]);
    expect(inserted.episodes).toEqual([plan.episode.uuid, 7, 1, "첫 신호", 95000, 0, new Date(plan.releaseAt)]);
    expect(inserted.content_videos).toEqual([video.uuid, 9, video.key, 95000]);
    expect(inserted["content_images:POSTER"]).toEqual([poster.uuid, "DRAMA", 7, "POSTER", poster.key]);
    expect(inserted["content_images:EPISODE_COVER"]).toEqual([cover.uuid, "EPISODE", 9, "EPISODE_COVER", cover.key]);
    expect(connection.query.mock.calls.find(([sql]) => String(sql).includes("SCHEDULED"))?.[0]).toContain("'SCHEDULED'");
    expect(connection.commit).toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it("writes nothing and keeps the objects when an upload is missing or differs from the plan", async () => {
    const plan = await newPlan();
    const [poster, video] = plan.files;
    const files = storage({
      [poster.key]: { size: poster.size, contentType: poster.contentType },
      [video.key]: { size: video.size - 1, contentType: video.contentType },
    });
    expect(await finalizeUpload(plan, files, NOW)).toEqual({
      errors: {
        video: "업로드한 파일을 확인하지 못했어요. 다시 저장해 주세요.",
        cover: "업로드한 파일을 확인하지 못했어요. 다시 저장해 주세요.",
      },
    });
    expect(db.getConnection).not.toHaveBeenCalled();
    // The operator can press save again inside the plan's 2 hours, so nothing is removed yet.
    expect(files.remove).not.toHaveBeenCalled();
  });

  it("rejects an object stored with another Content-Type", async () => {
    const plan = await newPlan();
    const files = uploaded(plan);
    vi.mocked(files.head).mockResolvedValueOnce({ size: plan.files[0].size, contentType: "image/png" });
    expect(await finalizeUpload(plan, files, NOW)).toEqual({ errors: { poster: "업로드한 파일을 확인하지 못했어요. 다시 저장해 주세요." } });
  });

  it("returns the saved work instead of making a second one when the same plan is saved again", async () => {
    const plan = await newPlan();
    dbHandler = (sql) => (sql.includes("JOIN dramas d") ? [[{ uuid: plan.dramaUuid, title: "마지막 신호" }]] : [[]]);
    const files = storage();
    expect(await finalizeUpload(plan, files, NOW)).toEqual({ project: { uuid: plan.dramaUuid, title: "마지막 신호" } });
    expect(files.head).not.toHaveBeenCalled();
    expect(db.getConnection).not.toHaveBeenCalled();
  });

  it("refuses a plan whose release time passed while the upload was running", async () => {
    const plan = await newPlan();
    const files = uploaded(plan);
    const later = new Date(plan.releaseAt);
    expect(await finalizeUpload(plan, files, later)).toEqual({
      errors: { releaseAt: "공개 예정 일시가 이미 지났어요. 일시를 고쳐 다시 저장해 주세요." },
    });
    expect(files.head).not.toHaveBeenCalled();
    expect(db.getConnection).not.toHaveBeenCalled();
  });

  it("rolls back and keeps the objects when a row cannot be written", async () => {
    const plan = await newPlan();
    connectionHandler = (sql, params) => {
      if (sql.includes("INSERT INTO content_videos")) throw new Error("db down");
      return sql.includes("INSERT") ? [{ insertId: 1 }] : refsFound(sql, params);
    };
    const files = uploaded(plan);
    await expect(finalizeUpload(plan, files, NOW)).rejects.toThrow("db down");
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it("returns the saved work when a second save with the same plan reaches the transaction", async () => {
    const plan = await newPlan();
    connectionHandler = (sql) =>
      sql.includes("JOIN dramas d") ? [[{ uuid: plan.dramaUuid, title: "마지막 신호" }]] : [[]];
    const files = uploaded(plan);
    expect(await finalizeUpload(plan, files, NOW)).toEqual({ project: { uuid: plan.dramaUuid, title: "마지막 신호" } });
    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.query.mock.calls.some(([sql]) => String(sql).includes("INSERT"))).toBe(false);
    expect(files.remove).not.toHaveBeenCalled();
  });

  it("reports a taken episode number and rolls back", async () => {
    const plan = await newPlan();
    connectionHandler = (sql, params) => {
      if (sql.includes("INSERT INTO episodes")) {
        throw Object.assign(new Error("Duplicate entry for key 'uq_episodes_drama_id_episode_number'"), { code: "ER_DUP_ENTRY" });
      }
      return sql.includes("INSERT") ? [{ insertId: 1 }] : refsFound(sql, params);
    };
    const files = uploaded(plan);
    expect(await finalizeUpload(plan, files, NOW)).toEqual({ errors: { episodeNumber: "이미 있는 회차 번호예요." } });
    expect(connection.rollback).toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });
});

describe("discardExpiredUpload", () => {
  it("keeps everything while the plan can still be retried", async () => {
    const plan = await newPlan();
    const files = storage();
    await discardExpiredUpload(plan, files, new Date(plan.exp - 1));
    expect(files.remove).not.toHaveBeenCalled();
  });

  it("removes the objects no row points at once the plan has expired", async () => {
    const plan = await newPlan();
    dbHandler = () => [[{ storageKey: plan.files[1].key }]];
    const files = storage();
    await discardExpiredUpload(plan, files, new Date(plan.exp));
    expect(files.remove.mock.calls.map(([key]) => key)).toEqual([plan.files[0].key, plan.files[2].key]);
  });
});

describe("discardUpload", () => {
  it("never deletes an object a saved row points at", async () => {
    const plan = await newPlan();
    dbHandler = () => [[{ storageKey: plan.files[1].key }]];
    const files = storage();
    await discardUpload(plan, files);
    expect(files.remove.mock.calls.map(([key]) => key)).toEqual([plan.files[0].key, plan.files[2].key]);
  });
});
