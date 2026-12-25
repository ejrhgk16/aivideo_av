"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { requireOperator, signOut } from "@/lib/auth";
import {
  hideCampaign,
  hideProject,
  publishCampaign,
  publishProject,
  unpublishCampaign,
  unpublishProject,
  type StatusChangeResult,
} from "@/lib/publish";

export async function logout() {
  await signOut();
  redirect("/login");
}

const statusChanges = { publishProject, publishCampaign, hideProject, hideCampaign, unpublishProject, unpublishCampaign };
export type StatusChange = keyof typeof statusChanges;

/** Publish, cancel and emergency stop buttons on the project and campaign screens. uuid is the project or campaign uuid. */
export async function changeStatus(change: StatusChange, uuid: string): Promise<StatusChangeResult> {
  await requireOperator();
  if (!Object.hasOwn(statusChanges, change) || typeof uuid !== "string") return { error: "요청을 처리하지 못했어요." };
  try {
    const result = await statusChanges[change](uuid);
    refresh();
    return result;
  } catch (error) {
    console.error(error);
    return { error: "상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
}
