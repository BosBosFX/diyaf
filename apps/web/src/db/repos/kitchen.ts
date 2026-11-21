import { ACTIVE_ORDER_STATUSES, orderKitchenSummary } from '@diyaf/shared';
import type { KitchenOrderStatus, OrderKitchenSummary } from '@diyaf/shared';
import { db, type LocalOrderLine } from '../dexie';
import { findOpenShift, readDevice } from './sales';

/*
 * Server-owned kitchen status on the POS (M3.0 contract; offline-sync-engineer, M3.3b).
 * ARCHITECTURE §12.2, decision #88; M6 X2 "Served" (§15.3, decision #130).
 *
 * The POS keeps kitchen status INSIDE its own Dexie `orderLines` rows: kitchenStatus,
 * preparingAt, readyAt and (M6) servedAt are copied from the server (`kitchen_snapshot` / `kitchen_status` stream
 * events). This copy:
 *  - touches only `orderLines` (never `orders`), never bumps order.version and never enqueues an
 *    op (the server ignores device kitchen fields except pending → new, §5.3 step 4);
 *  - updates only lines that exist locally with sentAt ≠ null (unknown ids are ignored: other
 *    devices' orders are never stored, §5.4.13), and only when a field actually differs;
 *  - runs in its own short 'rw' transaction over `orderLines`, so it serialises with sales
 *    mutations, and salesRepo.mergeLines carries the copied values into the next upsert.
 */

/** Orders whose summary went from a non-ready state to 'ready' because of this apply. */
export interface KitchenApplyResult {
  becameReady: { orderId: string; ticketLabel: string; tableId: string | null; readyAt: string }[];
  /** Lines actually written. */
  updatedLines: number;
}

/** Orders whose badge is shown: active plus paid (a pay-first takeaway may still be cooking). */
const BADGE_STATUSES = [...ACTIVE_ORDER_STATUSES, 'paid'] as const;

/** Server kitchen statuses a SENT local line may take (never back to 'pending'). */
const SENT_STATUSES: ReadonlySet<string> = new Set(['new', 'preparing', 'ready']);

/** Absent ≡ null (rows and events from before M6, #130). */
const servedOf = (l: { servedAt?: string | null }): string | null => l.servedAt ?? null;

/**
 * Every live sent line is ready AND served (#130). Computed here rather than read from the shared
 * summary so the "ready" notice rule does not depend on the summary's M6 fields.
 */
function allServed(lines: readonly LocalOrderLine[]): boolean {
  const sent = lines.filter((l) => l.sentAt !== null && SENT_STATUSES.has(l.kitchenStatus));
  return sent.length > 0 && sent.every((l) => l.kitchenStatus === 'ready' && servedOf(l) !== null);
}

function groupByOrder(lines: readonly LocalOrderLine[]): Map<string, LocalOrderLine[]> {
  const m = new Map<string, LocalOrderLine[]>();
  for (const l of lines) {
    const list = m.get(l.orderId);
    if (list) list.push(l);
    else m.set(l.orderId, [l]);
  }
  return m;
}

export const kitchenRepo = {
  /**
   * Copies server kitchen fields into local orderLines (rules above). `becameReady` lists orders
   * whose orderKitchenSummary(...).state was not 'ready' before and is 'ready' after (computed
   * inside the same transaction), except orders that are already fully served after the apply
   * (the waiter has it: no "ready" notice, and there is never a notice for served, #130). The
   * caller decides whether to notify (live events) or stay silent (snapshots).
   * Only kitchenStatus/preparingAt/readyAt/servedAt are copied (sentAt stays the device's); a
   * server 'pending' never overwrites a locally sent line; servedAt is kept only on a 'ready' line
   * (served_not_ready). Later entries for the same line win.
   */
  async applyKitchenStatuses(orders: readonly KitchenOrderStatus[]): Promise<KitchenApplyResult> {
    if (!orders.length) return { becameReady: [], updatedLines: 0 };
    const orderIds = [...new Set(orders.map((o) => o.orderId))];
    return db.transaction('rw', db.orderLines, async () => {
      const before = groupByOrder(await db.orderLines.where('orderId').anyOf(orderIds).toArray());
      const after = new Map<string, LocalOrderLine[]>();
      for (const [id, lines] of before)
        after.set(
          id,
          lines.map((l) => ({ ...l })),
        );

      const changed = new Map<string, LocalOrderLine>();
      for (const o of orders) {
        const local = after.get(o.orderId);
        if (!local) continue; // not this device's order (or not stored any more)
        const byId = new Map(local.map((l) => [l.id, l]));
        for (const s of o.lines) {
          const l = byId.get(s.id);
          if (!l || l.sentAt === null) continue;
          if (!SENT_STATUSES.has(s.kitchenStatus)) continue;
          const servedAt = s.kitchenStatus === 'ready' ? servedOf(s) : null;
          if (
            l.kitchenStatus === s.kitchenStatus &&
            l.preparingAt === s.preparingAt &&
            l.readyAt === s.readyAt &&
            servedOf(l) === servedAt
          ) {
            continue;
          }
          l.kitchenStatus = s.kitchenStatus;
          l.preparingAt = s.preparingAt;
          l.readyAt = s.readyAt;
          if (servedOf(l) !== servedAt) l.servedAt = servedAt;
          changed.set(l.id, l);
        }
      }
      if (changed.size) {
        // Field-level update: never rewrites the rest of the row (sales mutations own it).
        await Promise.all(
          [...changed.values()].map((l) =>
            db.orderLines.update(l.id, {
              kitchenStatus: l.kitchenStatus,
              preparingAt: l.preparingAt,
              readyAt: l.readyAt,
              // only when it was ever set: pre-M6 rows keep their shape (absent ≡ null)
              ...('servedAt' in l ? { servedAt: l.servedAt ?? null } : {}),
            }),
          ),
        );
      }

      const becameReady: KitchenApplyResult['becameReady'] = [];
      const seen = new Set<string>();
      for (const o of orders) {
        if (seen.has(o.orderId)) continue;
        seen.add(o.orderId);
        const prev = before.get(o.orderId);
        const next = after.get(o.orderId);
        if (!prev || !next) continue;
        const was = orderKitchenSummary(prev);
        const now = orderKitchenSummary(next);
        if (was.state !== 'ready' && now.state === 'ready' && !allServed(next)) {
          const last = [...orders].reverse().find((x) => x.orderId === o.orderId) ?? o;
          becameReady.push({
            orderId: o.orderId,
            ticketLabel: last.ticketLabel,
            tableId: last.tableId,
            readyAt: now.readyAt ?? last.readyAt ?? new Date().toISOString(),
          });
        }
      }
      return { becameReady, updatedLines: changed.size };
    });
  },

  /**
   * orderKitchenSummary per order for this device's orders of the OPEN shift with status
   * open|held|billed|paid (paid: a pay-first takeaway may still be cooking). Keyed by orderId;
   * orders without sent lines have state 'none'.
   */
  async getKitchenSummaries(): Promise<Record<string, OrderKitchenSummary>> {
    const device = await readDevice();
    const shift = await findOpenShift(device?.id);
    if (!shift) return {};
    const orders = await db.orders
      .where('shiftId')
      .equals(shift.id)
      .filter((o) => (BADGE_STATUSES as readonly string[]).includes(o.status))
      .toArray();
    if (!orders.length) return {};
    const lines = groupByOrder(
      await db.orderLines
        .where('orderId')
        .anyOf(orders.map((o) => o.id))
        .toArray(),
    );
    const out: Record<string, OrderKitchenSummary> = {};
    for (const o of orders) out[o.id] = orderKitchenSummary(lines.get(o.id) ?? []);
    return out;
  },

  /** orderKitchenSummary of one local order; undefined if the order is not local. */
  async getOrderKitchenSummary(orderId: string): Promise<OrderKitchenSummary | undefined> {
    const order = await db.orders.get(orderId);
    if (!order) return undefined;
    return orderKitchenSummary(await db.orderLines.where('orderId').equals(orderId).toArray());
  },
};
