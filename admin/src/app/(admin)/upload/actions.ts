"use server";

import { refresh } from "next/cache";

import { requireOperator, sessionSecret } from "@/lib/auth";
import { s3Storage } from "@/lib/storage";
import { discardExpiredUpload, finalizeUpload, planUpload } from "@/lib/upload";
import { createPlanToken, readPlanToken, uploadOrder, type PlannedFile } from "@/lib/uploadPlan";
import { readUploadInput, type UploadErrors } from "@/lib/uploadValidation";

// Files never pass through these actions (Server Actions cap the body at 1 MB). The browser asks for one presigned PUT
// URL per file right before sending it, PUTs the file straight to S3, then calls saveUpload, which checks the objects
// and writes the rows.

export type PreparedUpload = {
  errors?: UploadErrors;
  /** Shown when the step failed for a reason the operator cannot fix in a field. */
  message?: string;
  plan?: string;
  /** Expiry of the plan token, epoch ms. */
  exp?: number;
  /** In upload order: the small images first, the video last. */
  uploads?: { field: PlannedFile["field"]; contentType: string }[];
};

export type SavedUpload = {
  errors?: UploadErrors;
  message?: string;
  saved?: { projectUuid: string; projectTitle: string };
};

export type FileUploadUrl = { url?: string; message?: string };

const FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
const EXPIRED = "업로드 준비가 만료됐어요. 다시 저장해 주세요.";

export async function prepareUpload(rawInput: unknown): Promise<PreparedUpload> {
  await requireOperator();
  try {
    const result = await planUpload(readUploadInput(rawInput), new Date());
    if ("errors" in result) {
      // Errors can come from a stale tab, so re-render with the current projects and episode numbers.
      refresh();
      return { errors: result.errors };
    }
    return {
      plan: createPlanToken(result.plan, sessionSecret()),
      exp: result.plan.exp,
      uploads: uploadOrder(result.plan.files).map(({ field, contentType }) => ({ field, contentType })),
    };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}

/**
 * The PUT URL for one file of a plan, made just before the browser sends that file. A URL lives 10 minutes, so issuing
 * them one at a time keeps the video's URL from running out while the images are still uploading.
 */
export async function createFileUploadUrl(planToken: string, field: PlannedFile["field"]): Promise<FileUploadUrl> {
  await requireOperator();
  const plan = readPlanToken(planToken, sessionSecret(), Date.now());
  if (!plan) return { message: EXPIRED };
  const file = plan.files.find((candidate) => candidate.field === field);
  if (!file) return { message: FAILED };
  try {
    return { url: await s3Storage.createPutUrl(file.key, file.contentType, file.size) };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}

export async function saveUpload(planToken: string): Promise<SavedUpload> {
  await requireOperator();
  const now = Date.now();
  const plan = readPlanToken(planToken, sessionSecret(), now);
  if (!plan) {
    // An authentic token past its 2 hours can no longer save anything; it does say which objects to remove.
    const expired = readPlanToken(planToken, sessionSecret(), now, { allowExpired: true });
    if (expired) await discardExpiredUpload(expired, s3Storage, new Date(now)).catch((error) => console.error(error));
    return { message: EXPIRED };
  }
  try {
    const result = await finalizeUpload(plan, s3Storage, new Date(now));
    // Re-render so the project list and taken episode numbers include the new rows.
    refresh();
    if ("errors" in result) return { errors: result.errors };
    return { saved: { projectUuid: result.project.uuid, projectTitle: result.project.title } };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}

/**
 * Called when the browser gives a plan up: objects stay while the plan can still be retried, and only what no row
 * points at is removed once it has expired.
 */
export async function abortUpload(planToken: string): Promise<void> {
  await requireOperator();
  const plan = readPlanToken(planToken, sessionSecret(), Date.now(), { allowExpired: true });
  if (!plan) return;
  try {
    await discardExpiredUpload(plan, s3Storage, new Date());
  } catch (error) {
    console.error(error);
  }
}
