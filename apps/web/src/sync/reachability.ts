import { API_BASE, ApiError } from '../lib/api-client';
import type { ErrorCode } from '../lib/types';
import { connectivityOf, useSyncStatus } from './status';

/*
 * "Server unreachable counts as offline" (ARCHITECTURE §14.11, decision #128).
 *
 *   online = navigator.onLine && reachable        (offlineReason: 'device' wins over 'server')
 *
 *  - Unreachable = a request that got no answer from our server: fetch rejected, our own timeout
 *    abort, or a 502/503/504 WITHOUT our JSON error envelope (Caddy / Railway's edge saying the
 *    upstream is down). Any enveloped response (our own 5xx included) and every 4xx is an answer,
 *    so it marks the server reachable. 401 (#118) is therefore never "unreachable": the predicates
 *    isUnreachableError (status 0/502–504) and isDeviceAuthLost (401) are disjoint.
 *    Likewise a 403 TENANT_SUSPENDED/BRANCH_INACTIVE (§20.4) is an answer: a blocked device stays
 *    `online`; sync/access-blocked pauses its sync instead.
 *  - Recovery: while reachable is false and the OS is online, ONE probe loop calls GET /health
 *    with backoff 2 s, 4 s, 8 s, 16 s, then every 30 s (reset on `online` and when the tab becomes
 *    visible). Any 200 → reportReachable(); the false → true flip of `online` reaches the scheduler
 *    (push + pull now) and lib/sse (reconnect) through onOnlineChange.
 *  - The probe loop only runs between startReachability() and its disposer (the sync scheduler
 *    owns it), so modules used alone (tests) never start background requests.
 * Connectivity fields of useSyncStatus are written only here.
 */

export const SYNC_TIMEOUTS = {
  pullMs: 15_000,
  pushMs: 20_000,
  probeMs: 5_000,
  pinLoginMs: 8_000,
  sseConnectMs: 10_000,
} as const;

/** Probe delays: 2 s, 4 s, 8 s, 16 s, then 30 s forever. */
export const PROBE_BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 30_000] as const;

export const HEALTH_PATH = '/health';

/**
 * Code of an un-enveloped 502/503/504 (an edge or proxy answered, not our api). Client-only member
 * of the web ErrorCode union.
 */
export const UPSTREAM_UNAVAILABLE: ErrorCode = 'UPSTREAM_UNAVAILABLE';

export function isUpstreamStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/** ApiError(0, NETWORK, 'timeout'): what every SYNC_TIMEOUTS abort turns into. */
export function timeoutError(): ApiError {
  return new ApiError(0, 'NETWORK', 'timeout');
}

export function isUnreachableError(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.status === 0) return e.code === 'NETWORK';
  return isUpstreamStatus(e.status) && e.code === UPSTREAM_UNAVAILABLE;
}

/**
 * Run `fn` with an AbortSignal that fires after `ms`. Rejects with timeoutError() at that moment,
 * even if `fn` ignores the signal (the body read is covered too when it happens inside `fn`).
 */
export async function withTimeout<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(timeoutError());
      ctrl.abort();
    }, ms);
  });
  try {
    return await Promise.race([fn(ctrl.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────────── connectivity state ─────────────────────────────

function deviceOnlineNow(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function setConnectivity(p: { deviceOnline?: boolean; reachable?: boolean }): void {
  const s = useSyncStatus.getState();
  const next = connectivityOf(
    p.deviceOnline ?? s.offlineReason !== 'device',
    p.reachable ?? s.reachable,
  );
  if (
    next.online !== s.online ||
    next.reachable !== s.reachable ||
    next.offlineReason !== s.offlineReason
  ) {
    useSyncStatus.setState(next);
  }
}

/**
 * The combined flag, with navigator.onLine read live (and copied into the store if it changed
 * without an event). Use this for gating instead of navigator.onLine.
 */
export function isOnline(): boolean {
  const dev = deviceOnlineNow();
  setConnectivity({ deviceOnline: dev });
  return dev && useSyncStatus.getState().reachable;
}

/** Any HTTP answer from our server (2xx, 4xx, enveloped 5xx). */
export function reportReachable(): void {
  clearProbeTimer();
  probeStep = 0;
  setConnectivity({ reachable: true, deviceOnline: deviceOnlineNow() });
}

/**
 * A request failed with isUnreachableError. With the OS offline the device explains the failure,
 * so the server verdict is left alone; otherwise reachable = false and the probe loop starts.
 */
export function reportUnreachable(_cause: ApiError): void {
  if (!deviceOnlineNow()) {
    setConnectivity({ deviceOnline: false });
    return;
  }
  const was = useSyncStatus.getState().reachable;
  setConnectivity({ reachable: false, deviceOnline: true });
  if (was) probeStep = 0;
  scheduleProbe();
}

/** Report the outcome of a request to our server: an answer, or an unreachable error. */
export function reportOutcome(e: unknown): void {
  if (isUnreachableError(e)) reportUnreachable(e as ApiError);
  else if (e instanceof ApiError && e.status > 0) reportReachable();
}

// ───────────────────────────── device (OS) events ─────────────────────────────

let deviceRefs = 0;
const onDeviceOnline = () => setConnectivity({ deviceOnline: true });
const onDeviceOffline = () => setConnectivity({ deviceOnline: false });

/** Ref-counted window online/offline listeners that keep offlineReason 'device' current. */
function watchDevice(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  if (deviceRefs++ === 0) {
    window.addEventListener('online', onDeviceOnline);
    window.addEventListener('offline', onDeviceOffline);
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--deviceRefs === 0) {
      window.removeEventListener('online', onDeviceOnline);
      window.removeEventListener('offline', onDeviceOffline);
    }
  };
}

/** Subscribe to changes of the combined online flag (lib/sse uses it instead of window events). */
export function onOnlineChange(fn: (online: boolean) => void): () => void {
  const unwatch = watchDevice();
  const unsubscribe = useSyncStatus.subscribe((s, prev) => {
    if (s.online !== prev.online) fn(s.online);
  });
  return () => {
    unsubscribe();
    unwatch();
  };
}

// ───────────────────────────── probe loop ─────────────────────────────

let active = 0;
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeStep = 0;
let probing: Promise<boolean> | null = null;

export function probeDelayMs(step: number): number {
  return PROBE_BACKOFF_MS[Math.min(Math.max(0, step), PROBE_BACKOFF_MS.length - 1)]!;
}

function clearProbeTimer(): void {
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = null;
}

function scheduleProbe(): void {
  if (active === 0 || probeTimer || probing || useSyncStatus.getState().reachable) return;
  probeTimer = setTimeout(() => {
    probeTimer = null;
    if (useSyncStatus.getState().reachable || active === 0) return;
    // OS offline: the `online` event restarts the loop.
    if (!deviceOnlineNow()) return;
    probeStep += 1;
    void probeNow();
  }, probeDelayMs(probeStep));
}

function restartProbe(): void {
  clearProbeTimer();
  probeStep = 0;
  void probeNow();
}

async function runProbe(): Promise<boolean> {
  try {
    return await withTimeout(SYNC_TIMEOUTS.probeMs, async (signal) => {
      let res: Response;
      try {
        res = await fetch(`${API_BASE}${HEALTH_PATH}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          credentials: 'same-origin',
          signal,
        });
      } catch {
        return false;
      }
      if (res.status !== 200) return false;
      // Our api's body, not a captive portal's 200 HTML. `db: 'down'` still counts: the api answered.
      try {
        const body = (await res.json()) as { status?: unknown } | null;
        return body?.status === 'ok';
      } catch {
        return false;
      }
    });
  } catch {
    return false; // timeout
  }
}

/**
 * One GET /api/v1/health (no auth, cache 'no-store', SYNC_TIMEOUTS.probeMs). A 200 with our health
 * body (`status: 'ok'`) → reportReachable(); otherwise the loop keeps going.
 */
export function probeNow(): Promise<boolean> {
  if (probing) return probing;
  const p = runProbe().then((ok) => {
    probing = null;
    if (ok) reportReachable();
    else scheduleProbe();
    return ok;
  });
  probing = p;
  return p;
}

/**
 * Installs listeners: 'online' → probe now when unreachable; 'offline' → offlineReason 'device';
 * tab visible while unreachable → probe now. Enables the probe loop. Returns a disposer.
 * Called by the sync scheduler.
 */
export function startReachability(): () => void {
  active += 1;
  const unwatch = watchDevice();
  const onOnline = () => {
    if (!useSyncStatus.getState().reachable) restartProbe();
  };
  const onVisible = () => {
    if (
      document.visibilityState === 'visible' &&
      !useSyncStatus.getState().reachable &&
      deviceOnlineNow()
    ) {
      restartProbe();
    }
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  setConnectivity({ deviceOnline: deviceOnlineNow() });
  scheduleProbe();

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    active -= 1;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    unwatch();
    if (active === 0) clearProbeTimer();
  };
}

/** Test helper: forget the probe loop state (timers, step, in-flight probe). */
export function __resetReachabilityForTests(): void {
  clearProbeTimer();
  probeStep = 0;
  probing = null;
}

/** Test helper: the current probe step (number of loop probes since the last reset). */
export function __probeStepForTests(): number {
  return probeStep;
}
