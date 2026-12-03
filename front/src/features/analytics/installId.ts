import { randomUUID } from 'expo-crypto';
import { readInstallId, writeInstallId } from '../../common/storage/installIdStorage';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let cached: string | null = null;

/**
 * Random per-install UUID v4 for analytics (native SecureStore, web localStorage). It is not a device ID or ad ID and
 * does not change on login/logout. If storage fails, the ID lives only for this run.
 */
export function getInstallId(): string {
  if (cached !== null) return cached;
  try {
    const stored = readInstallId();
    if (stored && UUID_PATTERN.test(stored)) {
      cached = stored.toLowerCase();
      return cached;
    }
  } catch {
    // Fall through to a fresh ID.
  }
  cached = randomUUID();
  try {
    writeInstallId(cached);
  } catch {
    // Keep the in-memory ID for this run.
  }
  return cached;
}

/** Test support: forget the cached ID so the next call reads storage again. */
export function resetInstallIdForTests(): void {
  cached = null;
}
