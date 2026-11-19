import Dexie from 'dexie';
import { idTimestamp, newId, type SyncAction, type SyncOpOf } from '@diyaf/shared';
import { db, type OutboxRow } from '../db/dexie';

/*
 * Outbox (ARCHITECTURE §5.3, §5.4.3, §5.4.13). Every op is written in the SAME Dexie transaction
 * as the rows it describes, so a crash can never leave a sale without its op or an op without
 * its sale. Ops are pushed in primary-key (opId) order.
 */

/** An op as the repo builds it (opId/clientTs/attempts are added here). */
export type NewOp = {
  [A in SyncAction]: { entity: SyncOpOf<A>['entity']; action: A; payload: SyncOpOf<A>['payload'] };
}[SyncAction];

const HEX = '0123456789abcdef';

/** A UUIDv7 with the given millisecond timestamp and random tail. */
export function uuidv7At(ms: number): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let t = Math.max(0, Math.floor(ms));
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = 0x70 | (b[6]! & 0x0f);
  b[8] = 0x80 | (b[8]! & 0x3f);
  let s = '';
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) s += '-';
    s += HEX[b[i]! >> 4]! + HEX[b[i]! & 15]!;
  }
  return s;
}

/**
 * A new opId strictly greater than `lastKey` (the outbox's current highest key). newId() is
 * monotonic only within one JS realm; this also keeps push order = commit order across tabs
 * (outbox writes are serialised by IndexedDB) and after a reload with the clock set back.
 */
export function nextOpId(lastKey: string | undefined): string {
  const id = newId();
  if (!lastKey || id > lastKey) return id;
  let ms: number;
  try {
    ms = idTimestamp(lastKey) + 1;
  } catch {
    return id;
  }
  return uuidv7At(ms);
}

function assertInWriteTransaction(): void {
  const tx = Dexie.currentTransaction;
  if (!tx || tx.mode !== 'readwrite' || !tx.storeNames.includes('outbox')) {
    throw new Error('enqueueOp must run inside a Dexie rw transaction that includes `outbox`');
  }
}

/**
 * Appends one op. MUST be called inside the caller's rw transaction (which includes `outbox`),
 * so the op commits or aborts together with the data it carries.
 *
 * `coalesceOrderId` (order.upsert only): pending upserts of that order are deleted first, so only
 * the newest full aggregate is pushed (§5.4.3). This is safe even if a deleted op is already in
 * flight: the server applies it (or not) and the newer op, with a higher version, follows it.
 */
export async function enqueueOp(
  op: NewOp,
  opts: { coalesceOrderId?: string; now?: string } = {},
): Promise<OutboxRow> {
  assertInWriteTransaction();
  if (opts.coalesceOrderId && op.action === 'upsert') {
    const id = opts.coalesceOrderId;
    await db.outbox
      .where('entity')
      .equals('order')
      .filter(
        (r) => r.action === 'upsert' && (r.payload as { order?: { id?: string } }).order?.id === id,
      )
      .delete();
  }
  const lastKey = (await db.outbox.toCollection().lastKey()) as string | undefined;
  const row: OutboxRow = {
    opId: nextOpId(lastKey),
    entity: op.entity,
    action: op.action,
    payload: op.payload,
    clientTs: opts.now ?? new Date().toISOString(),
    attempts: 0,
    lastError: null,
  };
  await db.outbox.add(row);
  return row;
}

/** The wire shape of an outbox row (§5.3 SyncOp). */
export function toWireOp(r: OutboxRow) {
  return {
    opId: r.opId,
    entity: r.entity,
    action: r.action,
    payload: r.payload,
    clientTs: r.clientTs,
  };
}

/** Actions that carry a fiscal document (counted as "sales" on the revoked screen). */
export const SALE_ACTIONS: readonly string[] = ['settle', 'refund'];

/**
 * Moves parked ops back into the outbox (keeping their opId, so a retry can never double-post).
 * Ops the server rejected stay rejected on retry (it records them); this is for ops parked by
 * the client (RETRY_LIMIT, REQUEST_REJECTED) after the cause was fixed.
 */
export async function retryFailedOps(opIds?: string[]): Promise<number> {
  return db.transaction('rw', db.outbox, db.outboxFailed, async () => {
    const rows = opIds
      ? (await db.outboxFailed.bulkGet(opIds)).filter((r) => r !== undefined)
      : await db.outboxFailed.toArray();
    for (const { failedAt: _f, ...row } of rows) {
      await db.outbox.put({ ...row, attempts: 0, headFailures: 0 });
      await db.outboxFailed.delete(row.opId);
    }
    return rows.length;
  });
}
