import { PULL_ENTITY_KEYS, pullResponseSchema, type PullResponse } from '@diyaf/shared';
import { db, getMeta, type MetaRow } from '../db/dexie';
import { ApiError } from '../lib/api-client';
import { useDeviceStore } from '../stores/device-store';
import { deviceRequest } from './http';
import { warmImageCache } from './image-cache';
import { handleDeviceRevoked } from './revoked';
import { toApiError, useSyncStatus } from './status';

/*
 * Reference-data pull (ARCHITECTURE §5.2). One response is applied in ONE Dexie rw transaction
 * over every REF store + meta, and the new cursor is written inside that same transaction, so a
 * failure anywhere leaves both the data and the cursor exactly as they were.
 */

export const PULL_LOCK = 'diyaf-pull';

export type PullResult =
  | { status: 'applied'; reset: boolean; cursor: string; upserts: number; deletes: number }
  /** no-device: not registered; offline: navigator.onLine is false; superseded: the device
   *  binding or cursor changed while the request was in flight, so the response was dropped. */
  | { status: 'skipped'; reason: 'no-device' | 'offline' | 'superseded' }
  | { status: 'revoked' };

let inflight: Promise<PullResult> | null = null;

/**
 * Pull and apply reference data once. Single-flight: a call made while a pull is running joins
 * it. Across tabs, pulls are serialised with the `diyaf-pull` Web Lock when available.
 * Rejects with an ApiError on network/server/apply failure (also recorded in useSyncStatus).
 */
export function pullOnce(): Promise<PullResult> {
  inflight ??= (async () => {
    try {
      return await withPullLock(runPull);
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function withPullLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return fn();
  return locks.request(PULL_LOCK, fn);
}

async function runPull(): Promise<PullResult> {
  const token = useDeviceStore.getState().deviceToken;
  if (!token) return { status: 'skipped', reason: 'no-device' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    useSyncStatus.setState({ online: false });
    return { status: 'skipped', reason: 'offline' };
  }

  useSyncStatus.setState({ pulling: true });
  try {
    const sentCursor = (await getMeta('pullCursor')) ?? null;
    const qs = sentCursor ? `?cursor=${encodeURIComponent(sentCursor)}` : '';
    let raw: unknown;
    try {
      raw = await deviceRequest<unknown>(`/sync/pull${qs}`, { token });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DEVICE_REVOKED') {
        await handleDeviceRevoked();
        return { status: 'revoked' };
      }
      throw e;
    }
    const parsed = pullResponseSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(0, 'UNKNOWN', 'Invalid pull response');

    const result = await applyPull(parsed.data, { token, sentCursor });
    if (result.status === 'applied') {
      const lastPulledAt = (await getMeta('lastPulledAt')) ?? new Date().toISOString();
      useSyncStatus.setState({ online: true, error: null, lastPulledAt, revoked: false });
      void warmImageCache();
    }
    return result;
  } catch (e) {
    const err = toApiError(e);
    useSyncStatus.setState({ error: err, online: err.code === 'NETWORK' ? false : true });
    throw err;
  } finally {
    useSyncStatus.setState({ pulling: false });
  }
}

/**
 * Apply one pull response atomically. Exported for tests.
 * `expect` guards against applying a stale response: the token and cursor read inside the
 * transaction must still be the ones the request was made with (compare-and-set).
 */
export async function applyPull(
  res: PullResponse,
  expect: { token: string; sentCursor: string | null },
): Promise<PullResult> {
  return db.transaction('rw', [...db.refTables(), db.meta], async () => {
    const [tokenRow, cursorRow] = await db.meta.bulkGet(['deviceToken', 'pullCursor']);
    if (
      tokenRow?.value !== expect.token ||
      ((cursorRow?.value as string | undefined) ?? null) !== expect.sentCursor
    ) {
      return { status: 'skipped', reason: 'superseded' } as const;
    }

    if (res.reset) await Promise.all(db.refTables().map((t) => t.clear()));

    let upserts = 0;
    let deletes = 0;
    for (const key of PULL_ENTITY_KEYS) {
      const table = db.refTable(key);
      const gone = res.reset ? undefined : res.tombstones[key];
      if (gone?.length) {
        await table.bulkDelete(gone);
        deletes += gone.length;
      }
      const rows = res.entities[key];
      if (rows.length) {
        await table.bulkPut(rows);
        upserts += rows.length;
      }
    }

    const meta: MetaRow[] = [
      { key: 'pullCursor', value: res.cursor },
      { key: 'lastPulledAt', value: new Date().toISOString() },
    ];
    await db.meta.bulkPut(meta);
    return { status: 'applied', reset: res.reset, cursor: res.cursor, upserts, deletes } as const;
  });
}

/** Restore lastPulledAt into the status store (call once on start). */
export async function hydrateSyncStatus(): Promise<void> {
  const lastPulledAt = (await getMeta('lastPulledAt')) ?? null;
  useSyncStatus.setState({ lastPulledAt });
}

/** Test helper: forget an in-flight pull (after a test aborted mid-pull). */
export function __resetPullForTests(): void {
  inflight = null;
}
