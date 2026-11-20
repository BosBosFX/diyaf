import { resetDeviceData, type DeviceInfo } from '../db/dexie';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { IMAGE_CACHE } from './image-cache';
import { resetPushBackoff } from './push';
import { clearSyncStatus } from './status';

/*
 * "Reset this device" (ARCHITECTURE §14.6, decision #119). The only function the UI calls.
 * Order matters: the local wipe first (atomic, refused while anything is unsynced or a shift is
 * open), the server revoke second (by the UI, best effort), so a refused wipe can never leave a
 * revoked device holding data.
 */

/** localStorage keys scoped to the device binding (removed); every other key is kept. */
export const DEVICE_SCOPED_STORAGE_KEYS = ['diyaf.kds.station'] as const;
export const DEVICE_SCOPED_STORAGE_PREFIXES = ['diyaf.pinlock.'] as const;

/**
 * resetDeviceData(), then: useDeviceStore → { deviceToken: null, info: null }; a PIN session (if any) is cleared;
 * useSyncStatus back to its initial state (revoked false, pending/failed 0); best effort (never throws after the wipe):
 * caches.delete(IMAGE_CACHE), localStorage 'diyaf.kds.station' and every 'diyaf.pinlock.*' key.
 * Kept: the admin session, the service worker + precache, 'diyaf.lang', 'diyaf.pos.autoprint', 'diyaf.kds.muted'.
 * Pull/push schedulers find no token and idle; SSE feeds are owned by unmounted screens.
 * @throws UnsyncedDataError | DeviceResetBlockedError (nothing changed)
 */
export async function resetThisDevice(): Promise<{ device: DeviceInfo | null }> {
  const result = await resetDeviceData();

  // In-memory state follows the (already committed) wipe. Nothing below may throw.
  useDeviceStore.setState({ deviceToken: null, info: null });
  if (useAuthStore.getState().user?.amr === 'pin') useAuthStore.getState().clear();
  clearSyncStatus();
  resetPushBackoff();

  clearDeviceStorage();
  await clearImageCache();
  return result;
}

function clearDeviceStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        ((DEVICE_SCOPED_STORAGE_KEYS as readonly string[]).includes(k) ||
          DEVICE_SCOPED_STORAGE_PREFIXES.some((p) => k.startsWith(p)))
      ) {
        doomed.push(k);
      }
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage disabled: nothing to clear */
  }
}

async function clearImageCache(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete(IMAGE_CACHE);
  } catch {
    /* best effort */
  }
}
