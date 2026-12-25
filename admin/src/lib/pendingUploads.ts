/**
 * Plan tokens this browser still holds. Objects of a failed upload stay in S3 for the plan's 2 hours, and the server
 * removes the ones no row points at once it has expired; this list is what lets the next visit to the upload screen
 * hand those expired plans back. Kept in localStorage because the tab that made them is usually gone by then.
 */
export type PendingPlan = { token: string; exp: number };

const STORAGE_KEY = "admin.uploadPlans";
/** A handful is enough; the list only exists until plans expire. */
const MAX_PLANS = 20;

type ReadWriteStorage = Pick<Storage, "getItem" | "setItem">;

function parse(raw: string | null): PendingPlan[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is PendingPlan =>
        typeof item === "object" && item !== null && typeof item.token === "string" && typeof item.exp === "number",
    );
  } catch {
    return [];
  }
}

const write = (storage: ReadWriteStorage, plans: PendingPlan[]) => storage.setItem(STORAGE_KEY, JSON.stringify(plans));

/** Records a plan so its leftovers can be cleaned after it expires. */
export function rememberPlan(storage: ReadWriteStorage, plan: PendingPlan) {
  const plans = parse(storage.getItem(STORAGE_KEY)).filter((item) => item.token !== plan.token);
  write(storage, [...plans, plan].slice(-MAX_PLANS));
}

/** Drops a plan whose save went through; its objects are rows now and must stay. */
export function forgetPlan(storage: ReadWriteStorage, token: string) {
  write(storage, parse(storage.getItem(STORAGE_KEY)).filter((item) => item.token !== token));
}

/** Removes and returns the plans that have expired, so their objects can be cleaned up. */
export function takeExpiredPlans(storage: ReadWriteStorage, nowMs: number): PendingPlan[] {
  const plans = parse(storage.getItem(STORAGE_KEY));
  const expired = plans.filter((item) => item.exp <= nowMs);
  if (expired.length) write(storage, plans.filter((item) => item.exp > nowMs));
  return expired;
}
