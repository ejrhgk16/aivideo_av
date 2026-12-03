"use server";

import { refresh } from "next/cache";

import { requireOperator, sessionSecret } from "@/lib/auth";
import { s3Storage } from "@/lib/storage";
import { discardUpload, finalizeUpload, planUpload } from "@/lib/upload";
import { createPlanToken, readPlanToken, type PlannedFile } from "@/lib/uploadPlan";
import { readUploadInput, type UploadErrors } from "@/lib/uploadValidation";

// Files never pass through these actions (Server Actions cap the body at 1 MB). The browser PUTs each file straight
// to S3 with a presigned URL from prepareUpload, then calls saveUpload, which checks the objects and writes the rows.

export type PreparedUpload = {
  errors?: UploadErrors;
  /** Shown when the step failed for a reason the operator cannot fix in a field. */
  message?: string;
  plan?: string;
  uploads?: { field: PlannedFile["field"]; url: string; contentType: string }[];
};

export type SavedUpload = {
  errors?: UploadErrors;
  message?: string;
  saved?: { projectUuid: string; projectTitle: string };
};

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
    const uploads = await Promise.all(
      result.plan.files.map(async ({ field, key, contentType, size }) => ({
        field,
        contentType,
        url: await s3Storage.createPutUrl(key, contentType, size),
      })),
    );
    return { plan: createPlanToken(result.plan, sessionSecret()), uploads };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}

export async function saveUpload(planToken: string): Promise<SavedUpload> {
  await requireOperator();
  const plan = readPlanToken(planToken, sessionSecret(), Date.now());
  if (!plan) return { message: EXPIRED };
  try {
    const result = await finalizeUpload(plan, s3Storage);
    // Re-render so the project list and taken episode numbers include the new rows.
    refresh();
    if ("errors" in result) return { errors: result.errors };
    return { saved: { projectUuid: result.project.uuid, projectTitle: result.project.title } };
  } catch (error) {
    console.error(error);
    return { message: FAILED };
  }
}

/** Called when a browser PUT failed: removes whatever part of the upload reached S3. */
export async function abortUpload(planToken: string): Promise<void> {
  await requireOperator();
  const plan = readPlanToken(planToken, sessionSecret(), Date.now());
  if (!plan) return;
  try {
    await discardUpload(plan, s3Storage);
  } catch (error) {
    console.error(error);
  }
}
