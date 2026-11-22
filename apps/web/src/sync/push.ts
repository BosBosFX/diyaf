import { liveQuery } from 'dexie';
import {
  PUSH_MAX_OPS,
  pushResponseSchema,
  type AccessBlockedCode,
  type OpResult,
} from '@diyaf/shared';
import { db, getMeta, setMeta, type OutboxFailedRow, type OutboxRow } from '../db/dexie';
import { ApiError } from '../lib/api-client';
import { useDeviceStore } from '../stores/device-store';
import { accessBlockedCode, isAccessBlocked, markAccessBlocked } from './access-blocked';
import { deviceRequest } from './http';
import { toWireOp } from './outbox';
import { pullOnce } from './pull';
import { SYNC_TIMEOUTS, isOnline } from './reachability';
import { handleDeviceRevoked, isDeviceAuthLost } from './revoked';
import { toApiError, useSyncStatus } from './status';

/*
 * Push client (ARCHITECTURE §5.3, §5.4.13).
 *  - Ops go out in opId order (= creation order), in batches of ≤ PUSH_MAX_OPS.
 *  - One push in flight per device: a single-flight promise per tab + the `diyaf-push` Web Lock
 *    across tabs (a Dexie lease in meta where Web Locks are unavailable, e.g. plain-http LAN).
 *  - applied | duplicate | stale → the row is deleted; rejected → moved to outboxFailed with the
 *    server's error; not_processed (or a transport error) → kept, attempts + 1, retried with
 *    exponential backoff + jitter (capped).
 *  - Poison control, so one op can never block the queue forever:
 *      · the server answered 200 but stopped at the same head op PUSH_POISON_LIMIT times →
 *        parked (RETRY_LIMIT). A server whose DB is down fails auth with a 5xx first, so an
 *        outage does not count toward this;
 *      · the server refuses the request itself (400/413) → the batch is halved down to one op,
 *        and that op is parked (REQUEST_REJECTED).
 *    Parked rows stay on the device (never deleted) and show in the failed counter.
 *  - Reachability (§14.11): each request has a SYNC_TIMEOUTS.pushMs timeout; a timed-out push may
 *    still have been applied, which is safe because ops are idempotent by opId (the retry answers
 *    `duplicate`). Background rounds skip while the server is unreachable (the probe recovers).
 *  - Access blocked (§20.4, #159): while useSyncStatus.blocked is set no push is sent (skipped
 *    'blocked'); a 403 TENANT_SUSPENDED/BRANCH_INACTIVE answer calls markAccessBlocked() and
 *    returns 'blocked' WITHOUT counting an attempt, parking or growing the backoff. The queue
 *    waits on the device and drains when the probe sees the access restored.
 */

export const PUSH_LOCK = 'diyaf-push';
export const PUSH_DEBOUNCE_MS = 300;
export const PUSH_BACKOFF_BASE_MS = 2_000;
export const PUSH_BACKOFF_MAX_MS = 5 * 60_000;
export const PUSH_POISON_LIMIT = 5;
/** Fallback lease (no Web Locks): validity, and how often the holder renews it mid-push. */
export const PUSH_LEASE_MS = 60_000;
export const PUSH_LEASE_RENEW_MS = 20_000;

export type PushResult =
  | {
      status: 'done';
      /** Ops sent (over all batches). */
      sent: number;
      /** applied | duplicate | stale (deleted from the outbox). */
      acked: number;
      /** Moved to outboxFailed (server rejected, or parked by the client). */
      failed: number;
      /** Left in the outbox after a not_processed answer (a retry is scheduled). */
      deferred: number;
    }
  | { status: 'skipped'; reason: 'no-device' | 'offline' | 'backoff' | 'busy' | 'blocked' }
  | { status: 'revoked' }
  /** The server answered 403 with an access-blocked code; the outbox is untouched. */
  | { status: 'blocked'; code: AccessBlockedCode }
  | { status: 'error'; error: ApiError };

// ───────────────────────────── backoff ─────────────────────────────

let failures = 0;
let retryAt = 0;

/** Exponential backoff with jitter: base·2^(n−1), capped, then scaled by [0.5, 1). */
export function backoffDelay(n: number, random: () => number = Math.random): number {
  const raw = Math.min(PUSH_BACKOFF_MAX_MS, PUSH_BACKOFF_BASE_MS * 2 ** Math.max(0, n - 1));
  return Math.round(raw * (0.5 + random() * 0.5));
}

function noteFailure(): void {
  failures += 1;
  retryAt = Date.now() + backoffDelay(failures);
  scheduleRetry();
}

function noteSuccess(): void {
  failures = 0;
  retryAt = 0;
}

/** Back online, or a manual "sync now": try immediately. */
export function resetPushBackoff(): void {
  failures = 0;
  retryAt = 0;
}

export function pushBackoffState(): { failures: number; retryAt: number } {
  return { failures, retryAt };
}

// ───────────────────────────── locking ─────────────────────────────

const TAB_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * Takes or extends this tab's lease; false while another tab holds an unexpired one. Used to
 * acquire and, every PUSH_LEASE_RENEW_MS, to renew it during a push.
 */
async function takeLease(): Promise<boolean> {
  return db.transaction('rw', db.meta, async () => {
    const lease = (await db.meta.get('pushLease'))?.value as
      { owner: string; until: number } | undefined;
    const now = Date.now();
    if (lease && lease.owner !== TAB_ID && lease.until > now) return false;
    await db.meta.put({ key: 'pushLease', value: { owner: TAB_ID, until: now + PUSH_LEASE_MS } });
    return true;
  });
}

async function releaseLease(): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const lease = (await db.meta.get('pushLease'))?.value as { owner: string } | undefined;
    if (lease?.owner === TAB_ID) await db.meta.delete('pushLease');
  });
}

async function withPushLock(fn: () => Promise<PushResult>): Promise<PushResult> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks) return locks.request(PUSH_LOCK, fn);
  if (!(await takeLease())) return { status: 'skipped', reason: 'busy' };
  // Keep the lease alive for pushes longer than PUSH_LEASE_MS (slow network, many batches).
  const renew = setInterval(() => void takeLease().catch(() => undefined), PUSH_LEASE_RENEW_MS);
  try {
    return await fn();
  } finally {
    clearInterval(renew);
    await releaseLease().catch(() => undefined);
  }
}

// ───────────────────────────── push ─────────────────────────────

let inflight: Promise<PushResult> | null = null;
let again = false;

export interface PushOptions {
  /** Ignore the backoff window (manual sync, back online, a new registration). */
  force?: boolean;
  /**
   * A background round (retry timer, the follow-up round): skipped while the server is
   * unreachable. Explicit pushes (after a repo commit, Retry) still make one attempt (§14.11).
   */
  background?: boolean;
}

/**
 * Push the outbox until it is empty (or a retry is needed). Never rejects. Single-flight: a call
 * made while a push runs joins it, and one more round runs after it (so an op committed at the
 * very end of a round is not left waiting for the next tick).
 */
export function pushOnce(opts: PushOptions = {}): Promise<PushResult> {
  if (inflight) {
    again = true;
    return inflight;
  }
  if (isAccessBlocked()) return Promise.resolve({ status: 'skipped', reason: 'blocked' });
  if (!opts.force && Date.now() < retryAt) {
    return Promise.resolve({ status: 'skipped', reason: 'backoff' });
  }
  const p = (async () => {
    try {
      return await withPushLock(() => runPush(opts));
    } catch (e) {
      // Dexie failure (quota, closed DB…): keep everything, retry later.
      const error = toApiError(e);
      useSyncStatus.setState({ pushError: error });
      noteFailure();
      return { status: 'error', error } as const;
    } finally {
      useSyncStatus.setState({ pushing: false });
    }
  })();
  inflight = p;
  void p.finally(() => {
    inflight = null;
    if (again) {
      again = false;
      if (autoPush) void pushOnce({ background: true });
    }
  });
  return p;
}

function isRequestRefused(e: ApiError): boolean {
  return e.status === 400 || e.status === 413;
}

async function runPush(opts: PushOptions): Promise<PushResult> {
  const { deviceToken: token, info: device } = useDeviceStore.getState();
  if (!token || !device) return { status: 'skipped', reason: 'no-device' };
  // Blocked while this push waited for the lock (another tab's request got the 403).
  if (isAccessBlocked()) return { status: 'skipped', reason: 'blocked' };
  if (!isOnline() && (opts.background || useSyncStatus.getState().offlineReason === 'device')) {
    return { status: 'skipped', reason: 'offline' };
  }

  const total = { sent: 0, acked: 0, failed: 0, deferred: 0 };
  let batchSize = PUSH_MAX_OPS;
  let answered = false;

  for (;;) {
    const batch = await db.outbox.orderBy(':id').limit(batchSize).toArray();
    if (!batch.length) break;
    useSyncStatus.setState({ pushing: true });

    let raw: unknown;
    try {
      raw = await deviceRequest<unknown>('/sync/push', {
        method: 'POST',
        token,
        body: { deviceId: device.id, ops: batch.map(toWireOp) },
        timeoutMs: SYNC_TIMEOUTS.pushMs,
      });
    } catch (e) {
      const err = toApiError(e);
      const blocked = accessBlockedCode(err);
      if (blocked) {
        // Not a failure of these ops: no attempt, no park, no backoff (#159).
        markAccessBlocked(blocked);
        await refreshSyncCounts();
        return { status: 'blocked', code: blocked };
      }
      if (isDeviceAuthLost(err)) {
        await handleDeviceRevoked();
        useSyncStatus.setState({ pushError: err });
        return { status: 'revoked' };
      }
      if (isRequestRefused(err)) {
        answered = true;
        if (batch.length > 1) {
          batchSize = Math.ceil(batch.length / 2);
          continue;
        }
        await park(batch[0]!, { code: 'REQUEST_REJECTED', message: `${err.code}: ${err.message}` });
        total.sent += 1;
        total.failed += 1;
        batchSize = PUSH_MAX_OPS;
        continue;
      }
      // Reachability was already reported by deviceRequest (§14.11).
      await markAttempt(batch, { code: err.code, message: err.message });
      useSyncStatus.setState({ pushError: err });
      noteFailure();
      await refreshSyncCounts();
      return { status: 'error', error: err };
    }

    answered = true;
    const parsed = pushResponseSchema.safeParse(raw);
    if (!parsed.success) {
      const err = new ApiError(0, 'UNKNOWN', 'Invalid push response');
      await markAttempt(batch, { code: err.code, message: err.message });
      useSyncStatus.setState({ pushError: err });
      noteFailure();
      await refreshSyncCounts();
      return { status: 'error', error: err };
    }

    const r = await applyPushResults(batch, parsed.data.results);
    total.sent += batch.length;
    total.acked += r.acked;
    total.failed += r.failed;
    if (r.poisoned) {
      // The head op was parked; the ops behind it were never tried: send them now.
      total.sent -= r.deferred;
      continue;
    }
    total.deferred += r.deferred;
    if (r.deferred > 0) {
      // The server stopped at a transient error: retry the rest later, in order.
      useSyncStatus.setState({
        pushError: new ApiError(503, 'INTERNAL', `${r.deferred} ops not processed`),
      });
      noteFailure();
      break;
    }
  }

  if (answered) {
    const now = new Date().toISOString();
    await setMeta('lastPushedAt', now);
    useSyncStatus.setState({ lastPushedAt: now });
    if (total.deferred === 0) {
      useSyncStatus.setState({ pushError: null });
      noteSuccess();
    }
  }
  await refreshSyncCounts();
  return { status: 'done', ...total };
}

async function park(row: OutboxRow, error: { code: string; message: string }): Promise<void> {
  await db.transaction('rw', db.outbox, db.outboxFailed, async () => {
    const cur = await db.outbox.get(row.opId);
    if (!cur) return;
    const failed: OutboxFailedRow = {
      ...cur,
      lastError: error,
      failedAt: new Date().toISOString(),
    };
    await db.outboxFailed.put(failed);
    await db.outbox.delete(row.opId);
  });
}

async function markAttempt(
  batch: OutboxRow[],
  error: { code: string; message: string },
): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    for (const op of batch) {
      const cur = await db.outbox.get(op.opId);
      if (cur) await db.outbox.put({ ...cur, attempts: cur.attempts + 1, lastError: error });
    }
  });
}

/**
 * Apply one push response to the outbox atomically. A row that is no longer in the outbox
 * (coalesced by a newer upsert while in flight) is skipped. A result missing for an op counts
 * as not_processed. Exported for tests.
 */
export async function applyPushResults(
  batch: OutboxRow[],
  results: OpResult[],
): Promise<{ acked: number; failed: number; deferred: number; poisoned: boolean }> {
  const byId = new Map(results.map((r) => [r.opId, r]));
  return db.transaction('rw', db.outbox, db.outboxFailed, async () => {
    let acked = 0;
    let failed = 0;
    let deferred = 0;
    let headSeen = false;
    let poisoned = false;
    const now = new Date().toISOString();
    for (const op of batch) {
      const res = byId.get(op.opId);
      const status = res?.status ?? 'not_processed';
      const cur = await db.outbox.get(op.opId);
      if (!cur) continue;
      if (status === 'applied' || status === 'duplicate' || status === 'stale') {
        await db.outbox.delete(op.opId);
        acked += 1;
      } else if (status === 'rejected') {
        const error = res?.error ?? { code: 'REJECTED', message: 'rejected without an error' };
        await db.outboxFailed.put({ ...cur, lastError: error, failedAt: now });
        await db.outbox.delete(op.opId);
        failed += 1;
      } else {
        const lastError = { code: 'NOT_PROCESSED', message: 'the server deferred this op' };
        const isHead = !headSeen;
        headSeen = true;
        const headFailures = (cur.headFailures ?? 0) + (isHead ? 1 : 0);
        if (isHead && headFailures >= PUSH_POISON_LIMIT) {
          await db.outboxFailed.put({
            ...cur,
            attempts: cur.attempts + 1,
            headFailures,
            lastError: {
              code: 'RETRY_LIMIT',
              message: `not processed ${headFailures} times at the head of the queue`,
            },
            failedAt: now,
          });
          await db.outbox.delete(op.opId);
          failed += 1;
          poisoned = true;
        } else {
          await db.outbox.put({ ...cur, attempts: cur.attempts + 1, headFailures, lastError });
          deferred += 1;
        }
      }
    }
    return { acked, failed, deferred, poisoned };
  });
}

// ───────────────────────────── triggers ─────────────────────────────

let autoPush = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** Enabled by the sync scheduler; while off, requestPush is a no-op (tests, before start). */
export function setAutoPush(enabled: boolean): void {
  autoPush = enabled;
  if (!enabled) {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (retryTimer) clearTimeout(retryTimer);
    debounceTimer = null;
    retryTimer = null;
  }
}

function scheduleRetry(): void {
  if (!autoPush) return;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(
    () => {
      retryTimer = null;
      void pushThenPull({ background: true });
    },
    Math.max(0, retryAt - Date.now()),
  );
}

/** Push; when the server accepted anything, pull right after (§5.4.13). Never rejects. */
export async function pushThenPull(opts: PushOptions = {}): Promise<PushResult> {
  const r = await pushOnce(opts);
  if (r.status === 'done' && r.acked > 0) await pullOnce().catch(() => undefined);
  return r;
}

/** Called by the sales repo after every commit: push soon (debounced). */
export function requestPush(): void {
  if (!autoPush) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void pushThenPull();
  }, PUSH_DEBOUNCE_MS);
}

// ───────────────────────────── status ─────────────────────────────

/** Read pending/failed from Dexie into useSyncStatus once. */
export async function refreshSyncCounts(): Promise<void> {
  const [pending, failed] = await Promise.all([db.outbox.count(), db.outboxFailed.count()]);
  useSyncStatus.setState({ pending, failed });
}

/** Keep pending/failed live from the two stores (any tab's writes). Returns an unsubscribe. */
export function watchSyncCounts(): () => void {
  const sub = liveQuery(() => Promise.all([db.outbox.count(), db.outboxFailed.count()])).subscribe({
    next: ([pending, failed]) => useSyncStatus.setState({ pending, failed }),
    error: () => undefined,
  });
  return () => sub.unsubscribe();
}

export async function hydratePushStatus(): Promise<void> {
  const lastPushedAt = (await getMeta('lastPushedAt')) ?? null;
  useSyncStatus.setState({ lastPushedAt });
  await refreshSyncCounts();
}

/** Test helper: forget in-memory push state (in-flight promise, backoff, timers). */
export function __resetPushForTests(): void {
  inflight = null;
  again = false;
  resetPushBackoff();
  setAutoPush(false);
}
