import { liveQuery } from 'dexie';
import { ACCESS_BLOCKED_CODES, type AccessBlockedCode } from '@diyaf/shared';
import { delMeta, getMeta, setMeta } from '../db/dexie';
import { ApiError } from '../lib/api-client';
import { deviceRequest } from './http';
import { pullOnce } from './pull';
import { pushOnce, resetPushBackoff } from './push';
import { SYNC_TIMEOUTS } from './reachability';
import { handleDeviceRevoked, isDeviceAuthLost } from './revoked';
import { useSyncStatus } from './status';

/*
 * M14 device access blocking (ARCHITECTURE §20.4, decision #159). Implemented by M14.3c
 * (offline-sync-engineer); M14.3b (frontend-dev) only calls these functions and reads
 * `useSyncStatus((s) => s.blocked)`.
 *
 * Rule: a 403 whose code is in ACCESS_BLOCKED_CODES on a device-token request (pull, push, SSE
 * connect, /device/me, /device/staff, /auth/pin-login, the KDS bump) or on a PIN-session user
 * request is NOT a device-auth loss (#118 stays 401-only): the binding, outbox, outboxFailed, every
 * DEV/REF row, the invoice chain and the PIN session are kept.
 *
 * While blocked:
 *  - pushOnce/pullOnce return { status: 'skipped', reason: 'blocked' } without a request, so no
 *    attempt is counted, nothing is parked and the push backoff does not grow (the user's rule:
 *    a suspended tenant's tablets do not upload; queued ops wait on the device);
 *  - lib/sse pauses every feed ('unauthorized' with the 403) and resumes it when the block clears;
 *  - the probe (GET /device/me) runs every ACCESS_PROBE_INTERVAL_MS, on the window `online` event
 *    and when the tab becomes visible. A 200 → blocked = null, meta cleared, push (forced, drains
 *    the outbox in order), then pull. A 401 (#118) → the block is dropped and the revoke flow runs.
 *  - `online`/`reachable` stay true: a 403 is an answer from our server (§14.11).
 * Cross-tab: the Dexie meta row is the shared truth; watchAccessBlocked() (started by the sync
 * scheduler) mirrors another tab's mark/clear into this tab's status.
 */

export const ACCESS_PROBE_INTERVAL_MS = 60_000;
export const DEVICE_ME_PATH = '/device/me';

/** The access-blocked code of a 403 ApiError, or null for anything else (401s included). */
export function accessBlockedCode(e: unknown): AccessBlockedCode | null {
  if (!(e instanceof ApiError) || e.status !== 403) return null;
  return (ACCESS_BLOCKED_CODES as readonly string[]).includes(e.code)
    ? (e.code as AccessBlockedCode)
    : null;
}

/** True while push/pull/feeds must not talk to the server. */
export function isAccessBlocked(): boolean {
  return useSyncStatus.getState().blocked !== null;
}

// ───────────────────────────── probe loop ─────────────────────────────

let probeTimer: ReturnType<typeof setInterval> | null = null;
let probing: Promise<boolean> | null = null;

const onWindowOnline = () => void probeAccessNow();
const onVisible = () => {
  if (document.visibilityState === 'visible') void probeAccessNow();
};

function startProbe(): void {
  if (probeTimer) return;
  probeTimer = setInterval(() => void probeAccessNow(), ACCESS_PROBE_INTERVAL_MS);
  if (typeof window !== 'undefined') window.addEventListener('online', onWindowOnline);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
}

function stopProbe(): void {
  if (!probeTimer) return;
  clearInterval(probeTimer);
  probeTimer = null;
  if (typeof window !== 'undefined') window.removeEventListener('online', onWindowOnline);
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
}

const deviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Drop the block locally and in meta (no push). */
async function dropBlock(): Promise<void> {
  stopProbe();
  if (useSyncStatus.getState().blocked !== null) useSyncStatus.setState({ blocked: null });
  await delMeta('accessBlocked').catch(() => undefined);
}

async function runProbe(): Promise<boolean> {
  if (deviceOffline()) return false;
  // Read the binding from Dexie, not the device store: this also runs at boot, before it loads.
  const token = (await getMeta('deviceToken')) ?? null;
  if (!token) {
    // No binding (reset or revoked meanwhile): nothing left to block.
    await dropBlock();
    return false;
  }
  try {
    await deviceRequest<unknown>(DEVICE_ME_PATH, { token, timeoutMs: SYNC_TIMEOUTS.probeMs });
  } catch (e) {
    const code = accessBlockedCode(e);
    if (code) {
      markAccessBlocked(code); // still blocked (a different code replaces the stored one)
      return false;
    }
    if (isDeviceAuthLost(e)) {
      // #118 unchanged: the device is gone on the server; the revoke screen replaces the gate.
      await dropBlock();
      await handleDeviceRevoked();
    }
    return false; // unreachable, 5xx, other 4xx: keep the block, the loop retries
  }
  const wasBlocked =
    useSyncStatus.getState().blocked !== null || (await getMeta('accessBlocked')) !== undefined;
  await dropBlock();
  if (wasBlocked) {
    // Reactivated: the queue that waited on the device goes first, in order, then reference data.
    resetPushBackoff();
    await pushOnce({ force: true });
    await pullOnce().catch(() => undefined);
  }
  return true;
}

// ───────────────────────────── public API ─────────────────────────────

/**
 * Enter the blocked state: useSyncStatus.blocked = code; Dexie meta `accessBlocked` = { code, at }
 * (no schema version bump); pause push and pull (no attempts counted, nothing parked, no backoff
 * growth); close open SSE feeds; start the probe (GET /device/me every 60 s, on `online`, on tab
 * visible). Idempotent; a different code replaces the stored one.
 */
export function markAccessBlocked(code: AccessBlockedCode): void {
  if (useSyncStatus.getState().blocked !== code) {
    // lib/sse listens to this flag and pauses every feed.
    useSyncStatus.setState({ blocked: code });
    void setMeta('accessBlocked', { code, at: new Date().toISOString() }).catch(() => undefined);
  }
  startProbe();
}

/**
 * One probe now (the gate's "Check again" button). Resolves true when /device/me answered 200:
 * then blocked = null, meta cleared, push runs immediately (drains the outbox), then pull, and SSE
 * feeds may reconnect. Resolves false while still blocked or unreachable. Never throws.
 */
export function probeAccessNow(): Promise<boolean> {
  probing ??= runProbe()
    .catch(() => false)
    .finally(() => {
      probing = null;
    });
  return probing;
}

/** Boot: restore `blocked` from Dexie meta before the first render of a device surface. */
export async function restoreAccessBlocked(): Promise<void> {
  try {
    const row = await getMeta('accessBlocked');
    if (!row) return;
    if (!(await getMeta('deviceToken'))) {
      await dropBlock(); // stale: the binding is gone
      return;
    }
    if (useSyncStatus.getState().blocked !== row.code) {
      useSyncStatus.setState({ blocked: row.code });
    }
    startProbe();
    // Reactivated while the tablet was off? Find out now (offline: the gate simply stays).
    if (!deviceOffline()) void probeAccessNow();
  } catch {
    /* Dexie unavailable: nothing to restore */
  }
}

/**
 * Mirror the meta row into this tab (another tab marked or cleared the block). Started by the sync
 * scheduler. A clear only applies after a row was seen, so this tab's own mark (state first, meta
 * write right after) is never undone by an earlier empty read. Returns an unsubscribe.
 */
export function watchAccessBlocked(): () => void {
  let seen: AccessBlockedCode | null = null;
  const sub = liveQuery(() => getMeta('accessBlocked')).subscribe({
    next: (row) => {
      const code = row?.code ?? null;
      const prev = seen;
      seen = code;
      if (code) {
        if (useSyncStatus.getState().blocked !== code) useSyncStatus.setState({ blocked: code });
        startProbe();
      } else if (prev && useSyncStatus.getState().blocked !== null) {
        stopProbe();
        useSyncStatus.setState({ blocked: null });
      }
    },
    error: () => undefined,
  });
  return () => sub.unsubscribe();
}

/** Test helper: stop the probe loop and forget an in-flight probe. */
export function __resetAccessBlockedForTests(): void {
  stopProbe();
  probing = null;
}

/** Test helper: is the probe loop running. */
export function __accessProbeRunningForTests(): boolean {
  return probeTimer !== null;
}
