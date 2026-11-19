import { useDeviceStore } from '../stores/device-store';
import { hydrateSyncStatus, pullOnce } from './pull';
import {
  hydratePushStatus,
  pushOnce,
  pushThenPull,
  resetPushBackoff,
  setAutoPush,
  watchSyncCounts,
} from './push';
import { useSyncStatus } from './status';

export const PULL_INTERVAL_MS = 60_000;
/** Push tick while the outbox is not empty (§5.4.13). */
export const PUSH_INTERVAL_MS = 15_000;

let stopCurrent: (() => void) | null = null;

/** Push first (so the server has this device's ops), then pull reference data. Never rejects. */
export async function syncNow(opts: { force?: boolean } = {}): Promise<void> {
  await pushOnce(opts);
  await pullOnce().catch(() => {
    /* recorded in useSyncStatus; the next trigger retries */
  });
}

/**
 * Sync scheduler (ARCHITECTURE §5.2, §5.4.13):
 *  - push then pull on start (as soon as a device token is loaded or registered), on `online`
 *    (backoff reset), and every 60 s while online and the page is visible;
 *  - push every 15 s while online and the outbox is not empty (respecting the push backoff), a
 *    debounced push after every sales commit (requestPush), and a pull after each push that the
 *    server accepted;
 *  - pending/failed kept live in useSyncStatus from the outbox stores.
 * Overlap is impossible: every trigger goes through the single-flight, Web-Locked pushOnce() and
 * pullOnce(). Returns a stop function. Idempotent: a second start replaces the first.
 */
export function startSyncScheduler(
  opts: { intervalMs?: number; pushIntervalMs?: number } = {},
): () => void {
  stopCurrent?.();
  const intervalMs = opts.intervalMs ?? PULL_INTERVAL_MS;
  const pushIntervalMs = opts.pushIntervalMs ?? PUSH_INTERVAL_MS;

  const ready = () => !!useDeviceStore.getState().deviceToken && navigator.onLine !== false;
  const trigger = (force = false) => {
    if (ready()) void syncNow({ force });
  };

  setAutoPush(true);
  void hydrateSyncStatus().catch(() => undefined);
  void hydratePushStatus().catch(() => undefined);
  const unwatch = watchSyncCounts();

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

  const onOnline = () => {
    useSyncStatus.setState({ online: true });
    resetPushBackoff();
    trigger(true);
  };
  const onOffline = () => useSyncStatus.setState({ online: false });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  const pullTimer = setInterval(() => {
    if (document.visibilityState === 'visible') trigger();
  }, intervalMs);
  const pushTimer = setInterval(() => {
    if (ready() && useSyncStatus.getState().pending > 0) void pushThenPull();
  }, pushIntervalMs);

  const stop = () => {
    clearInterval(pullTimer);
    clearInterval(pushTimer);
    unsubscribe();
    unwatch();
    setAutoPush(false);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

/** M1 name, kept for main.tsx and older callers: the scheduler now pushes as well as pulls. */
export const startPullScheduler = startSyncScheduler;
