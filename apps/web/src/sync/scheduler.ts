import { useDeviceStore } from '../stores/device-store';
import { isAccessBlocked, restoreAccessBlocked, watchAccessBlocked } from './access-blocked';
import { hydrateSyncStatus, pullOnce } from './pull';
import {
  hydratePushStatus,
  pushOnce,
  pushThenPull,
  resetPushBackoff,
  setAutoPush,
  watchSyncCounts,
} from './push';
import { isOnline, onOnlineChange, startReachability } from './reachability';
import { useSyncStatus } from './status';

export const PULL_INTERVAL_MS = 60_000;
/** Push tick while the outbox is not empty (§5.4.13). */
export const PUSH_INTERVAL_MS = 15_000;

let stopCurrent: (() => void) | null = null;

/** Push first (so the server has this device's ops), then pull reference data. Never rejects. */
export async function syncNow(opts: { force?: boolean; background?: boolean } = {}): Promise<void> {
  await pushOnce(opts);
  await pullOnce({ background: opts.background }).catch(() => {
    /* recorded in useSyncStatus; the next trigger retries */
  });
}

/**
 * Sync scheduler (ARCHITECTURE §5.2, §5.4.13, §14.11):
 *  - push then pull on start (as soon as a device token is loaded or registered), whenever the
 *    combined `online` flag (OS online AND server reachable) turns true (backoff reset), and every
 *    60 s while online and the page is visible;
 *  - push every 15 s while online and the outbox is not empty (respecting the push backoff), a
 *    debounced push after every sales commit (requestPush), and a pull after each push that the
 *    server accepted;
 *  - owns the reachability probe loop (startReachability): while the server is unreachable no
 *    timer fires a request, the probe recovers and its success flips `online` back;
 *  - pending/failed kept live in useSyncStatus from the outbox stores;
 *  - access blocked (§20.4, #159): no timer fires a push or pull while useSyncStatus.blocked is
 *    set (the access probe in sync/access-blocked owns recovery and pushes first on a 200); the
 *    Dexie meta row is mirrored across tabs (watchAccessBlocked).
 * Overlap is impossible: every trigger goes through the single-flight, Web-Locked pushOnce() and
 * pullOnce(). Returns a stop function. Idempotent: a second start replaces the first.
 */
export function startSyncScheduler(
  opts: { intervalMs?: number; pushIntervalMs?: number } = {},
): () => void {
  stopCurrent?.();
  const intervalMs = opts.intervalMs ?? PULL_INTERVAL_MS;
  const pushIntervalMs = opts.pushIntervalMs ?? PUSH_INTERVAL_MS;

  const ready = () => !!useDeviceStore.getState().deviceToken && !isAccessBlocked() && isOnline();
  const trigger = (force = false) => {
    if (ready()) void syncNow({ force, background: true });
  };

  const stopReachability = startReachability();
  setAutoPush(true);
  void hydrateSyncStatus().catch(() => undefined);
  void hydratePushStatus().catch(() => undefined);
  const unwatch = watchSyncCounts();
  // Boot after a reload while blocked: the gate shows offline, and no request goes out first.
  void restoreAccessBlocked();
  const unwatchBlocked = watchAccessBlocked();

  let prevToken = useDeviceStore.getState().deviceToken;
  if (prevToken) trigger();
  const unsubscribe = useDeviceStore.subscribe((s) => {
    if (s.deviceToken && s.deviceToken !== prevToken) {
      prevToken = s.deviceToken;
      trigger(true);
    } else {
      prevToken = s.deviceToken;
    }
  });

  // OS back online with the server reachable, or a successful probe: sync now.
  const unOnline = onOnlineChange((online) => {
    if (!online) return;
    resetPushBackoff();
    trigger(true);
  });

  const pullTimer = setInterval(() => {
    if (document.visibilityState === 'visible') trigger();
  }, intervalMs);
  const pushTimer = setInterval(() => {
    if (ready() && useSyncStatus.getState().pending > 0) void pushThenPull({ background: true });
  }, pushIntervalMs);

  const stop = () => {
    clearInterval(pullTimer);
    clearInterval(pushTimer);
    unsubscribe();
    unOnline();
    unwatch();
    unwatchBlocked();
    setAutoPush(false);
    stopReachability();
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

/** M1 name, kept for main.tsx and older callers: the scheduler now pushes as well as pulls. */
export const startPullScheduler = startSyncScheduler;
