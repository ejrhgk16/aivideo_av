import "server-only";

import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { Pool, PoolConnection } from "mysql2/promise";

import { getProject, listProjects } from "@/lib/catalog";
import { db } from "@/lib/db";
import { episodeCoverKey, episodeVideoKey, posterKey } from "@/lib/mediaKeys";
import type { ObjectStorage } from "@/lib/storage";
import { UPLOAD_PLAN_TTL_MS, type PlannedFile, type UploadPlan } from "@/lib/uploadPlan";
import {
  UPLOAD_FILE_RULES,
  parseReleaseAt,
  validateUpload,
  type FileMeta,
  type UploadErrors,
  type UploadInput,
} from "@/lib/uploadValidation";

export type UploadOptions = {
  companies: { uuid: string; name: string }[];
  genres: { id: number; name: string }[];
  /** Newest first, with the episode numbers already taken. */
  projects: { uuid: string; title: string; episodeNumbers: number[] }[];
};

export async function loadUploadOptions(): Promise<UploadOptions> {
  const [[companies], [genres], projects] = await Promise.all([
    db.query<RowDataPacket[]>("SELECT uuid, name FROM production_companies WHERE status = 'ACTIVE' ORDER BY name"),
    db.query<RowDataPacket[]>("SELECT id, name FROM genres ORDER BY display_order"),
    listProjects(),
  ]);
  return {
    companies: companies.map((row) => ({ uuid: row.uuid, name: row.name })),
    genres: genres.map((row) => ({ id: row.id, name: row.name })),
    projects: projects.map((project) => ({
      uuid: project.uuid,
      title: project.title,
      episodeNumbers: project.campaigns.map((campaign) => campaign.episodeNumber),
    })),
  };
}

export type PlanResult = { errors: UploadErrors } | { plan: UploadPlan };

/** Validates the form against the DB and decides UUIDs and storage keys. Nothing is written yet. */
export async function planUpload(input: UploadInput, now: Date): Promise<PlanResult> {
  const existing = input.mode === "existing" && input.projectUuid ? await getProject(input.projectUuid) : null;
  const episodeNumbers = existing?.campaigns.map((campaign) => campaign.episodeNumber) ?? [];
  const errors = validateUpload(input, episodeNumbers, now);
  const releaseAt = parseReleaseAt(input.releaseAt);
  if (input.mode === "existing" && input.projectUuid && !existing) {
    errors.project = "선택한 프로젝트를 찾지 못했어요. 다시 선택해 주세요.";
  }
  if (input.mode === "new" && !Object.keys(errors).length) {
    // Checked before the upload too, so a stale choice does not cost a 500 MB upload.
    Object.assign(errors, (await findProjectRefs(db, input.companyUuid, input.genreId)).errors);
  }
  if (Object.keys(errors).length || !releaseAt || !input.video) return { errors };

  const dramaUuid = existing?.uuid ?? randomUUID();
  const episodeUuid = randomUUID();
  const file = (field: PlannedFile["field"], meta: FileMeta, key: (uuid: string) => string): PlannedFile => {
    const uuid = randomUUID();
    const rule = field === "video" ? UPLOAD_FILE_RULES.video : UPLOAD_FILE_RULES.image;
    return { field, uuid, key: key(uuid), contentType: rule.contentType, size: meta.size };
  };
  const files = [
    ...(input.mode === "new" && input.poster ? [file("poster", input.poster, (uuid) => posterKey(dramaUuid, uuid))] : []),
    file("video", input.video, (uuid) => episodeVideoKey(dramaUuid, episodeUuid, uuid)),
    ...(input.cover ? [file("cover", input.cover, (uuid) => episodeCoverKey(dramaUuid, episodeUuid, uuid))] : []),
  ];
  return {
    plan: {
      exp: now.getTime() + UPLOAD_PLAN_TTL_MS,
      newProject:
        input.mode === "new"
          ? {
              title: input.projectTitle.trim(),
              companyUuid: input.companyUuid,
              genreId: input.genreId,
              description: input.description.trim(),
            }
          : null,
      dramaUuid,
      episode: {
        uuid: episodeUuid,
        number: Number(input.episodeNumber),
        title: input.campaignTitle.trim(),
        durationMs: Number(input.durationMs),
        pricePoints: Number(input.price),
      },
      releaseAt: releaseAt.toISOString(),
      files,
    },
  };
}

export type UploadResult = { errors: UploadErrors } | { project: { uuid: string; title: string } };

const isDuplicateEpisode = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  error.code === "ER_DUP_ENTRY" &&
  error.message.includes("uq_episodes_drama_id_episode_number");

/**
 * Checks every uploaded object against the plan, then saves the rows as SCHEDULED in one transaction. The public app
 * only serves PUBLISHED rows. Objects are kept whatever happens: the plan can still be saved again for 2 hours, and a
 * failed save must not cost the operator the upload. Rows already saved for the same plan are returned as they are, so
 * pressing save twice makes one work and one campaign.
 */
export async function finalizeUpload(plan: UploadPlan, storage: ObjectStorage, now: Date): Promise<UploadResult> {
  const saved = await findSavedEpisode(db, plan);
  if (saved) return { project: saved };
  // plan.releaseAt was checked when the plan was made; a long upload or a retry can pass that time.
  if (new Date(plan.releaseAt).getTime() <= now.getTime()) {
    return { errors: { releaseAt: RELEASE_AT_PASSED } };
  }
  const errors = await checkObjects(plan, storage);
  return Object.keys(errors).length ? { errors } : saveRows(plan);
}

const RELEASE_AT_PASSED = "공개 예정 일시가 이미 지났어요. 일시를 고쳐 다시 저장해 주세요.";

/** The work the plan already made, if a save went through before. */
async function findSavedEpisode(runner: Pool | PoolConnection, plan: UploadPlan) {
  const [rows] = await runner.query<RowDataPacket[]>(
    `SELECT d.uuid AS uuid, d.title AS title FROM episodes e JOIN dramas d ON d.id = e.drama_id WHERE e.uuid = ?`,
    [plan.episode.uuid],
  );
  return rows[0] ? { uuid: rows[0].uuid as string, title: rows[0].title as string } : null;
}

async function checkObjects(plan: UploadPlan, storage: ObjectStorage): Promise<UploadErrors> {
  const errors: UploadErrors = {};
  for (const file of plan.files) {
    const object = await storage.head(file.key);
    if (!object || object.size !== file.size || object.contentType !== file.contentType) {
      errors[file.field] = "업로드한 파일을 확인하지 못했어요. 다시 저장해 주세요.";
    }
  }
  return errors;
}

/**
 * Deletes the plan's objects once it has expired; before that the plan can still be retried, so nothing is removed.
 * Only objects no saved row points at are deleted, so a late call never removes live media.
 */
export async function discardExpiredUpload(plan: UploadPlan, storage: ObjectStorage, now: Date): Promise<void> {
  if (plan.exp > now.getTime()) return;
  await discardUpload(plan, storage);
}

/** Deletes the plan's objects that no saved row points at, so a retried or late call never removes live media. */
export async function discardUpload(plan: UploadPlan, storage: ObjectStorage): Promise<void> {
  const keys = plan.files.map((file) => file.key);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT storage_key AS storageKey FROM content_images WHERE storage_key IN (?)
     UNION SELECT storage_key FROM content_videos WHERE storage_key IN (?)`,
    [keys, keys],
  );
  const saved = new Set(rows.map((row) => row.storageKey as string));
  for (const key of keys) if (!saved.has(key)) await storage.remove(key);
}

async function saveRows(plan: UploadPlan): Promise<UploadResult> {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // Two presses of save with the same plan arrive together: the second finds the first's rows here.
    const saved = await findSavedEpisode(connection, plan);
    if (saved) {
      await connection.rollback();
      return { project: saved };
    }
    const result = await insertRows(connection, plan);
    await ("project" in result ? connection.commit() : connection.rollback());
    return result;
  } catch (error) {
    await connection.rollback();
    // Either unique key on episodes can collide: the plan's uuid (a save that landed twice) or the number (taken).
    if (error instanceof Error && "code" in error && error.code === "ER_DUP_ENTRY") {
      const saved = await findSavedEpisode(db, plan).catch(() => null);
      if (saved) return { project: saved };
      if (isDuplicateEpisode(error)) return { errors: { episodeNumber: "이미 있는 회차 번호예요." } };
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function findProjectRefs(connection: Pool | PoolConnection, companyUuid: string, genreId: string) {
  const [companies] = await connection.query<RowDataPacket[]>(
    "SELECT id FROM production_companies WHERE uuid = ? AND status = 'ACTIVE'",
    [companyUuid],
  );
  const [genres] = await connection.query<RowDataPacket[]>("SELECT id FROM genres WHERE id = ?", [genreId]);
  const errors: UploadErrors = {};
  if (!companies[0]) errors.company = "선택한 제작사를 쓸 수 없어요. 다시 선택해 주세요.";
  if (!genres[0]) errors.genre = "선택한 장르를 찾지 못했어요. 다시 선택해 주세요.";
  return { errors, companyId: companies[0]?.id as number | undefined, genreId: genres[0]?.id as number | undefined };
}

async function insertRows(connection: PoolConnection, plan: UploadPlan): Promise<UploadResult> {
  const releaseAt = new Date(plan.releaseAt);
  let project: { id: number; title: string };
  if (plan.newProject) {
    const { title, companyUuid, genreId, description } = plan.newProject;
    const refs = await findProjectRefs(connection, companyUuid, genreId);
    if (!refs.companyId || !refs.genreId) return { errors: refs.errors };

    const [drama] = await connection.query<ResultSetHeader>(
      `INSERT INTO dramas (uuid, production_company_id, public_slug, title, short_description, synopsis, status, published_at)
       VALUES (?, ?, ?, ?, ?, ?, 'SCHEDULED', ?)`,
      [plan.dramaUuid, refs.companyId, plan.dramaUuid, title, [...description].slice(0, 300).join(""), description, releaseAt],
    );
    await connection.query("INSERT INTO drama_genres (drama_id, genre_id) VALUES (?, ?)", [drama.insertId, refs.genreId]);
    project = { id: drama.insertId, title };
  } else {
    // The lock keeps concurrent uploads to the same project in line.
    const [rows] = await connection.query<RowDataPacket[]>("SELECT id, title FROM dramas WHERE uuid = ? FOR UPDATE", [
      plan.dramaUuid,
    ]);
    if (!rows[0]) return { errors: { project: "선택한 프로젝트를 찾지 못했어요. 다시 선택해 주세요." } };
    project = { id: rows[0].id, title: rows[0].title };
  }

  const { episode } = plan;
  const [inserted] = await connection.query<ResultSetHeader>(
    `INSERT INTO episodes (uuid, drama_id, episode_number, title, synopsis, duration_ms, price_points, status, published_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 'SCHEDULED', ?)`,
    [episode.uuid, project.id, episode.number, episode.title, episode.durationMs, episode.pricePoints, releaseAt],
  );
  for (const file of plan.files) {
    if (file.field === "video") {
      await connection.query(
        `INSERT INTO content_videos (uuid, content_type, content_id, kind, storage_key, duration_ms, display_order)
         VALUES (?, 'EPISODE', ?, 'FULL', ?, ?, 1)`,
        [file.uuid, inserted.insertId, file.key, episode.durationMs],
      );
    } else {
      const [contentType, contentId, kind] =
        file.field === "poster" ? ["DRAMA", project.id, "POSTER"] : ["EPISODE", inserted.insertId, "EPISODE_COVER"];
      await connection.query(
        `INSERT INTO content_images (uuid, content_type, content_id, kind, storage_key, display_order)
         VALUES (?, ?, ?, ?, ?, 1)`,
        [file.uuid, contentType, contentId, kind, file.key],
      );
    }
  }
  return { project: { uuid: plan.dramaUuid, title: project.title } };
}
