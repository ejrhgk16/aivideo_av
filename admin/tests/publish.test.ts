import { beforeEach, describe, expect, it, vi } from "vitest";

let affected: (sql: string) => number;
let found = true;
const connection = {
  query: vi.fn(async (sql: string) =>
    sql.startsWith("SELECT") ? [found ? [{ id: 4, dramaId: 2 }] : []] : [{ affectedRows: affected(sql) }],
  ),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { getConnection: async () => connection } }));

const { hideCampaign, hideProject, publishCampaign, publishProject } = await import("@/lib/publish");

const updates = () => connection.query.mock.calls.map(([sql]) => String(sql)).filter((sql) => sql.startsWith("UPDATE"));

beforeEach(() => {
  vi.clearAllMocks();
  affected = () => 1;
  found = true;
});

describe("publish", () => {
  it("publishes only SCHEDULED rows, episodes only with a FULL video, the project only with a published episode", async () => {
    expect(await publishProject("drama-uuid")).toEqual({});
    const [episodes, dramas] = updates();
    expect(episodes).toMatch(/SET e\.status = 'PUBLISHED'[^]*e\.status = 'SCHEDULED'/);
    expect(episodes).toMatch(/v\.kind = 'FULL'/);
    expect(dramas).toMatch(/SET d\.status = 'PUBLISHED'[^]*d\.status = 'SCHEDULED'[^]*e\.status = 'PUBLISHED'/);
    // published_at keeps the scheduled time.
    for (const sql of updates()) expect(sql).not.toContain("published_at");
    expect(connection.commit).toHaveBeenCalled();
  });

  it("reports when the project has nothing to publish", async () => {
    affected = () => 0;
    expect((await publishProject("drama-uuid")).error).toBe("공개할 수 있는 항목이 없어요. 영상이 있는 공개 예정 캠페인이 필요해요.");
    expect(connection.rollback).toHaveBeenCalled();
    found = false;
    expect((await publishProject("missing")).error).toBe("프로젝트를 찾지 못했어요.");
  });

  it("publishes a campaign and then its SCHEDULED project", async () => {
    expect(await publishCampaign("episode-uuid")).toEqual({});
    const [episode, drama] = updates();
    expect(episode).toMatch(/e\.status = 'SCHEDULED' AND EXISTS/);
    expect(drama).toMatch(/d\.status = 'SCHEDULED'/);
  });

  it("refuses a campaign that is not SCHEDULED or has no video, without touching the project", async () => {
    affected = () => 0;
    expect((await publishCampaign("episode-uuid")).error).toBe("영상이 있는 공개 예정 캠페인만 공개할 수 있어요.");
    expect(updates()).toHaveLength(1);
    expect(connection.rollback).toHaveBeenCalled();
  });
});

describe("hide", () => {
  it("hides a SCHEDULED project and its SCHEDULED campaigns without deleting rows", async () => {
    expect(await hideProject("drama-uuid")).toEqual({});
    const sql = connection.query.mock.calls.map(([statement]) => String(statement));
    expect(sql.some((statement) => statement.includes("DELETE"))).toBe(false);
    for (const statement of updates()) expect(statement).toMatch(/SET status = 'HIDDEN'[^]*status = 'SCHEDULED'/);
    found = false;
    expect((await hideProject("published")).error).toBe("공개 예정인 프로젝트만 취소할 수 있어요.");
  });

  it("hides only a SCHEDULED campaign", async () => {
    expect(await hideCampaign("episode-uuid")).toEqual({});
    expect(updates()[0]).toMatch(/SET status = 'HIDDEN'[^]*AND status = 'SCHEDULED'/);
    affected = () => 0;
    expect((await hideCampaign("published")).error).toBe("공개 예정인 캠페인만 취소할 수 있어요.");
  });
});
