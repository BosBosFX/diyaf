import { useDeviceStore } from '../stores/device-store';
import { hydrateSyncStatus, pullOnce } from './pull';
import { useSyncStatus } from './status';

export const PULL_INTERVAL_MS = 60_000;

let stopCurrent: (() => void) | null = null;

/**
 * Pull reference data on start (as soon as a device token is loaded or registered), on the
 * `online` event, and every 60 s while online and the page is visible. Overlap is impossible:
 * every trigger goes through the single-flight, Web-Locked pullOnce(). Returns a stop function.
 * Idempotent: a second start replaces the first.
 */
export function startPullScheduler(opts: { intervalMs?: number } = {}): () => void {
  stopCurrent?.();
  const intervalMs = opts.intervalMs ?? PULL_INTERVAL_MS;

  const trigger = () => {
    if (!useDeviceStore.getState().deviceToken) return;
    if (navigator.onLine === false) return;
    pullOnce().catch(() => {
      /* recorded in useSyncStatus; the next trigger retries */
    });
  };

  void hydrateSyncStatus().catch(() => undefined);

  let prevToken = useDeviceStore.getState().deviceToken;
  if (prevToken) trigger();
  const unsubscribe = useDeviceStore.subscribe((s) => {
    if (s.deviceToken && s.deviceToken !== prevToken) {
      prevToken = s.deviceToken;
      trigger();
    } else {
      prevToken = s.deviceToken;
    }
  });

  const onOnline = () => {
    useSyncStatus.setState({ online: true });
    trigger();
  };
  const onOffline = () => useSyncStatus.setState({ online: false });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') trigger();
  }, intervalMs);

  const stop = () => {
    clearInterval(timer);
    unsubscribe();
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}
