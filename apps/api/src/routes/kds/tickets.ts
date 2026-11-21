import {
  buildKdsTickets,
  isKdsTicketCleared,
  KDS_MAX_TICKET_AGE_MS,
  KDS_RECALL_MAX,
  KDS_RECALL_WINDOW_MS,
  kdsTicketMatchesStation,
  orderKitchenSummary,
  formatTicketLabel,
  type KdsSnapshot,
  type KdsTicketDto,
  type KitchenOrderStatus,
} from '@diyaf/shared';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { devices, orderLines, orders, shifts, tables } from '../../db/schema';
import { loadAggregates } from '../orders/service';

type OrderRow = typeof orders.$inferSelect;

/** An order's tickets built from ALL its live sent lines (shared buildKdsTickets), no visibility rules. */
export async function buildTicketsForOrders(
  db: DbOrTx,
  tenantId: string,
  rows: OrderRow[],
): Promise<Map<string, KdsTicketDto[]>> {
  const out = new Map<string, KdsTicketDto[]>();
  if (rows.length === 0) return out;
  const aggs = await loadAggregates(db, tenantId, rows);
  const deviceIds = [...new Set(rows.map((r) => r.deviceId))];
  const tableIds = [...new Set(rows.map((r) => r.tableId).filter((t): t is string => t !== null))];
  const devRows = await db
    .select({ id: devices.id, code: devices.code })
    .from(devices)
    .where(and(eq(devices.tenantId, tenantId), inArray(devices.id, deviceIds)));
  const tableRows =
    tableIds.length === 0
      ? []
      : await db
          .select({ id: tables.id, name: tables.name })
          .from(tables)
          .where(and(eq(tables.tenantId, tenantId), inArray(tables.id, tableIds)));
  const codeOf = new Map(devRows.map((d) => [d.id, d.code]));
  const tableName = new Map(tableRows.map((t) => [t.id, t.name]));
  for (const a of aggs) {
    out.set(
      a.order.id,
      buildKdsTickets({
        order: a.order,
        lines: a.lines,
        deviceCode: codeOf.get(a.order.deviceId) ?? '',
        tableName: a.order.tableId ? (tableName.get(a.order.tableId) ?? null) : null,
      }),
    );
  }
  return out;
}

/** Safety cap (decision #87): a ticket none of whose lines was sent within the last 12 h never shows. */
export function isTooOld(t: KdsTicketDto, nowMs: number): boolean {
  const newest = Math.max(...t.lines.map((l) => Date.parse(l.sentAt)));
  return newest < nowMs - KDS_MAX_TICKET_AGE_MS;
}

/** GET /kds/tickets and the stream `snapshot` event (§12.1 "Snapshot query"). */
export async function loadKdsSnapshot(
  db: DbOrTx,
  tenantId: string,
  branchId: string,
  stationFilter: string | null,
  now = new Date(),
): Promise<KdsSnapshot> {
  const nowMs = now.getTime();
  const sentSince = new Date(nowMs - KDS_MAX_TICKET_AGE_MS);
  const readySince = new Date(nowMs - KDS_RECALL_WINDOW_MS - 5 * 60_000);
  const paidSince = new Date(nowMs - KDS_RECALL_WINDOW_MS);
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, branchId),
        isNull(orders.deletedAt),
        ne(orders.status, 'cancelled'),
        sql`exists (select 1 from ${orderLines} ol where ol.order_id = ${orders.id}
          and ol.tenant_id = ${orders.tenantId} and ol.deleted_at is null
          and ol.sent_at >= ${sentSince.toISOString()}::timestamptz
          and (ol.kitchen_status in ('new', 'preparing')
               or ol.ready_at >= ${readySince.toISOString()}::timestamptz
               or (ol.kitchen_status = 'ready'
                   and ${orders.paidAt} >= ${paidSince.toISOString()}::timestamptz)))`,
      ),
    );
  const byOrder = await buildTicketsForOrders(db, tenantId, rows);
  const visible: KdsTicketDto[] = [];
  const cleared: KdsTicketDto[] = [];
  for (const list of byOrder.values()) {
    for (const t of list) {
      if (!kdsTicketMatchesStation(t, stationFilter) || isTooOld(t, nowMs)) continue;
      if (isKdsTicketCleared(t, nowMs)) {
        if (t.clearAt && Date.parse(t.clearAt) >= nowMs - KDS_RECALL_WINDOW_MS) cleared.push(t);
      } else visible.push(t);
    }
  }
  visible.sort(
    (a, b) =>
      Date.parse(a.activeSince) - Date.parse(b.activeSince) ||
      a.ticketLabel.localeCompare(b.ticketLabel),
  );
  cleared.sort((a, b) => Date.parse(b.clearAt as string) - Date.parse(a.clearAt as string));
  return {
    tickets: visible,
    recent: cleared.slice(0, KDS_RECALL_MAX),
    serverTime: now.toISOString(),
  };
}

/** Kitchen state of one order for the POS that owns it (shared orderKitchenSummary). */
export function toKitchenOrderStatus(
  order: OrderRow,
  deviceCode: string,
  lines: {
    id: string;
    kitchenStatus: string;
    sentAt: string | null;
    preparingAt: string | null;
    readyAt: string | null;
    servedAt?: string | null;
  }[],
): KitchenOrderStatus {
  const sent = lines.filter((l) => l.sentAt !== null);
  const sum = orderKitchenSummary(sent);
  // M6 X2 (#130): served = state ready and every live sent line has servedAt (max).
  const allServed = sum.state === 'ready' && sent.length > 0 && sent.every((l) => l.servedAt);
  const servedAt = allServed
    ? (sent.map((l) => l.servedAt as string).sort()[sent.length - 1] ?? null)
    : null;
  return {
    orderId: order.id,
    ticketLabel: formatTicketLabel(deviceCode, order.ticketNo),
    tableId: order.tableId,
    state: sum.state,
    readyAt: sum.state === 'ready' ? sum.readyAt : null,
    servedAt,
    lines: sent.map((l) => ({
      id: l.id,
      kitchenStatus: l.kitchenStatus as KitchenOrderStatus['lines'][number]['kitchenStatus'],
      sentAt: l.sentAt,
      preparingAt: l.preparingAt,
      readyAt: l.readyAt,
      servedAt: l.servedAt ?? null,
    })),
  };
}

/** `kitchen_snapshot` (pos): this device's live, non-cancelled orders in an OPEN shift with ≥ 1 live sent line. */
export async function loadKitchenSnapshot(
  db: DbOrTx,
  tenantId: string,
  branchId: string,
  deviceId: string,
): Promise<KitchenOrderStatus[]> {
  const rows = await db
    .select({ o: orders, code: devices.code })
    .from(orders)
    .innerJoin(shifts, eq(shifts.id, orders.shiftId))
    .innerJoin(devices, eq(devices.id, orders.deviceId))
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, branchId),
        eq(orders.deviceId, deviceId),
        isNull(orders.deletedAt),
        ne(orders.status, 'cancelled'),
        eq(shifts.status, 'open'),
        sql`exists (select 1 from ${orderLines} ol where ol.order_id = ${orders.id}
          and ol.tenant_id = ${orders.tenantId} and ol.deleted_at is null and ol.sent_at is not null)`,
      ),
    );
  if (rows.length === 0) return [];
  const aggs = await loadAggregates(
    db,
    tenantId,
    rows.map((r) => r.o),
  );
  const codeOf = new Map(rows.map((r) => [r.o.id, r.code]));
  return aggs.map((a) => {
    const row = rows.find((r) => r.o.id === a.order.id) as (typeof rows)[number];
    return toKitchenOrderStatus(row.o, codeOf.get(a.order.id) ?? '', a.lines);
  });
}
