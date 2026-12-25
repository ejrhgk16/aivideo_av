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

const { hideCampaign, hideProject, publishCampaign, publishProject, unpublishCampaign, unpublishProject } = await import(
  "@/lib/publish"
);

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

describe("unpublish", () => {
  const statements = () => connection.query.mock.calls.map(([statement]) => String(statement));

  it("hides a PUBLISHED project and its PUBLISHED or SCHEDULED campaigns, keeping rows and published_at", async () => {
    expect(await unpublishProject("drama-uuid")).toEqual({});
    expect(statements()[0]).toMatch(/FROM dramas WHERE uuid = \? AND status = 'PUBLISHED' FOR UPDATE$/);
    const [drama, episodes] = updates();
    expect(drama).toMatch(/^UPDATE dramas SET status = 'HIDDEN'[^]*WHERE id = \? AND status = 'PUBLISHED'$/);
    expect(episodes).toMatch(/^UPDATE episodes SET status = 'HIDDEN'[^]*WHERE drama_id = \? AND status IN \('PUBLISHED', 'SCHEDULED'\)$/);
    expect(statements().some((statement) => statement.includes("DELETE"))).toBe(false);
    for (const statement of updates()) expect(statement).not.toContain("published_at");
    expect(connection.commit).toHaveBeenCalledOnce();
  });

  it("refuses a project that is not PUBLISHED without changing anything", async () => {
    found = false;
    expect((await unpublishProject("scheduled")).error).toBe("공개 중인 프로젝트만 공개 중지할 수 있어요.");
    expect(updates()).toEqual([]);
    expect(connection.rollback).toHaveBeenCalledOnce();
  });

  it("hides a PUBLISHED campaign, and its project only when no PUBLISHED campaign is left", async () => {
    expect(await unpublishCampaign("episode-uuid")).toEqual({});
    expect(statements()[0]).toMatch(/FROM episodes WHERE uuid = \? AND status = 'PUBLISHED' FOR UPDATE$/);
    const [episode, drama] = updates();
    expect(episode).toMatch(/^UPDATE episodes SET status = 'HIDDEN'[^]*WHERE id = \? AND status = 'PUBLISHED'$/);
    expect(drama).toMatch(
      /^UPDATE dramas d SET d\.status = 'HIDDEN'[^]*WHERE d\.id = \? AND d\.status = 'PUBLISHED'\s+AND NOT EXISTS \(SELECT 1 FROM episodes e WHERE e\.drama_id = d\.id AND e\.status = 'PUBLISHED'\)$/,
    );
    // The episode is hidden first, so the NOT EXISTS check already sees it gone; both use the selected row.
    expect(connection.query.mock.calls.slice(1).map((call) => (call as unknown[])[1])).toEqual([[4], [2]]);
    for (const statement of updates()) expect(statement).not.toContain("published_at");
    expect(statements().some((statement) => statement.includes("DELETE"))).toBe(false);
    expect(connection.commit).toHaveBeenCalledOnce();
  });

  it("keeps the project PUBLISHED while another campaign is still PUBLISHED", async () => {
    // The project update matches nothing when a PUBLISHED campaign remains.
    affected = (sql) => (sql.startsWith("UPDATE dramas") ? 0 : 1);
    expect(await unpublishCampaign("episode-uuid")).toEqual({});
    expect(updates()).toHaveLength(2);
    expect(connection.commit).toHaveBeenCalledOnce();
    expect(connection.rollback).not.toHaveBeenCalled();
  });

  it("refuses a campaign that is not PUBLISHED without changing anything", async () => {
    found = false;
    expect((await unpublishCampaign("scheduled")).error).toBe("공개 중인 캠페인만 공개 중지할 수 있어요.");
    expect(updates()).toEqual([]);
    expect(connection.rollback).toHaveBeenCalledOnce();
  });
});
