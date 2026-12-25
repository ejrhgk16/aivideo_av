import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * What the server decided before the browser uploads: validated values, new UUIDs, storage keys and the exact
 * size and type each object must have. The browser carries it between the server actions as a signed token, so
 * the save step trusts only values the server produced.
 */
export type PlannedFile = {
  field: "poster" | "video" | "cover";
  uuid: string;
  key: string;
  contentType: string;
  size: number;
};

export type UploadPlan = {
  /** Expiry in epoch ms. */
  exp: number;
  newProject: { title: string; companyUuid: string; genreId: string; description: string } | null;
  dramaUuid: string;
  episode: { uuid: string; number: number; title: string; durationMs: number; pricePoints: number };
  /** ISO instant of the scheduled release. */
  releaseAt: string;
  files: PlannedFile[];
};

/** Long enough to upload a 500 MB video on a slow line; each PUT URL itself expires after 10 minutes. */
export const UPLOAD_PLAN_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Upload order: the small images first and the video last, so a failed or abandoned attempt leaves little behind and a
 * retry has only the file that failed to send. plan.files keeps its own order, which the save step writes rows from.
 */
export function uploadOrder(files: PlannedFile[]): PlannedFile[] {
  return [...files].sort((a, b) => Number(a.field === "video") - Number(b.field === "video"));
}

// The prefix keeps a plan signature from ever matching a session cookie signature made with the same secret.
const sign = (body: string, secret: string) => createHmac("sha256", secret).update(`upload-plan.${body}`).digest("base64url");

export function createPlanToken(plan: UploadPlan, secret: string) {
  const body = Buffer.from(JSON.stringify(plan)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/**
 * The plan, or null for a forged, malformed or expired token. `allowExpired` reads a token that has passed its 2 hours
 * as well, which cleanup uses: such a plan can no longer upload or save anything, only have its leftovers removed.
 */
export function readPlanToken(
  token: unknown,
  secret: string,
  nowMs: number,
  { allowExpired = false }: { allowExpired?: boolean } = {},
): UploadPlan | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = Buffer.from(sign(body, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const plan = JSON.parse(Buffer.from(body, "base64url").toString()) as UploadPlan;
    return typeof plan.exp === "number" && (allowExpired || plan.exp > nowMs) ? plan : null;
  } catch {
    return null;
  }
}
