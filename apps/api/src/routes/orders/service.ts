import type {
  InvoiceListItem,
  OpenOrdersResponse,
  OrderAggregate,
  OrderDetail,
  OrderListItem,
  OrdersPage,
  OrdersQuery,
} from '@diyaf/shared';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Db, DbOrTx } from '../../db/client';
import {
  devices,
  invoices,
  orderLineModifiers,
  orderLines,
  orders,
  payments,
  tables,
} from '../../db/schema';
import { makeIdCursor, parseIdCursor } from '../../lib/cursor';
import { resolveReportBranch } from '../../lib/scope';
import type { DeviceAuth, UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { toInvoiceListItem, toLineDto, toOrderDto, toPaymentDto } from '../../services/sales-dto';

type OrderRow = typeof orders.$inferSelect;

/** Live lines + modifiers for the given orders, grouped as aggregates in the given order. */
export async function loadAggregates(
  db: DbOrTx,
  tenantId: string,
  rows: OrderRow[],
): Promise<OrderAggregate[]> {
  if (rows.length === 0) return [];
  const orderIds = rows.map((r) => r.id);
  const lineRows = await db
    .select()
    .from(orderLines)
    .where(
      and(
        eq(orderLines.tenantId, tenantId),
        inArray(orderLines.orderId, orderIds),
        isNull(orderLines.deletedAt),
      ),
    )
    .orderBy(asc(orderLines.lineNo));
  const modRows =
    lineRows.length === 0
      ? []
      : await db
          .select()
          .from(orderLineModifiers)
          .where(
            and(
              eq(orderLineModifiers.tenantId, tenantId),
              inArray(
                orderLineModifiers.orderLineId,
                lineRows.map((l) => l.id),
              ),
              isNull(orderLineModifiers.deletedAt),
            ),
          )
          .orderBy(asc(orderLineModifiers.createdAt), asc(orderLineModifiers.id));
  const modsByLine = new Map<string, (typeof modRows)[number][]>();
  for (const m of modRows) {
    const list = modsByLine.get(m.orderLineId) ?? [];
    list.push(m);
    modsByLine.set(m.orderLineId, list);
  }
  const linesByOrder = new Map<string, ReturnType<typeof toLineDto>[]>();
  for (const l of lineRows) {
    const list = linesByOrder.get(l.orderId) ?? [];
    list.push(toLineDto(l, modsByLine.get(l.id) ?? []));
    linesByOrder.set(l.orderId, list);
  }
  return rows.map((r) => ({ order: toOrderDto(r), lines: linesByOrder.get(r.id) ?? [] }));
}

/** GET /orders/open (device token, pos|kds): the branch's active orders from ALL devices. */
export async function listOpenOrders(db: Db, dev: DeviceAuth): Promise<OpenOrdersResponse> {
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, dev.tenantId),
        eq(orders.branchId, dev.branchId),
        isNull(orders.deletedAt),
        inArray(orders.status, ['open', 'held', 'billed']),
      ),
    )
    .orderBy(asc(orders.createdAt), asc(orders.id));
  return {
    items: await loadAggregates(db, dev.tenantId, rows),
    serverTime: new Date().toISOString(),
  };
}

const lineCountSql =
  sql<number>`(select count(*) from ${orderLines} ol where ol.order_id = ${orders.id} and ol.deleted_at is null)`.mapWith(
    Number,
  );

export async function listOrders(db: Db, auth: UserAuth, q: OrdersQuery): Promise<OrdersPage> {
  const branchId = await resolveReportBranch(db, auth, q.branchId);
  const after = parseIdCursor(q.cursor);
  const rows = await db
    .select({
      o: orders,
      deviceCode: devices.code,
      tableName: tables.name,
      lineCount: lineCountSql,
      invoiceNumber: invoices.invoiceNumber,
    })
    .from(orders)
    .innerJoin(devices, eq(devices.id, orders.deviceId))
    .leftJoin(tables, eq(tables.id, orders.tableId))
    .leftJoin(
      invoices,
      and(
        eq(invoices.orderId, orders.id),
        eq(invoices.type, 'simplified'),
        isNull(invoices.deletedAt),
      ),
    )
    .where(
      and(
        eq(orders.tenantId, auth.tenantId),
        branchId ? eq(orders.branchId, branchId) : undefined,
        isNull(orders.deletedAt),
        q.from ? gte(orders.businessDate, q.from) : undefined,
        q.to ? lte(orders.businessDate, q.to) : undefined,
        q.status ? eq(orders.status, q.status) : undefined,
        q.type ? eq(orders.type, q.type) : undefined,
        q.deviceId ? eq(orders.deviceId, q.deviceId) : undefined,
        after ? lt(orders.id, after) : undefined,
      ),
    )
    .orderBy(desc(orders.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      ...toOrderDto(r.o),
      deviceCode: r.deviceCode,
      tableName: r.tableName,
      lineCount: r.lineCount,
      invoiceNumber: r.invoiceNumber,
    })),
    nextCursor: rows.length > q.limit && last ? makeIdCursor(last.o.id) : null,
  };
}

export async function getOrderDetail(db: Db, auth: UserAuth, id: string): Promise<OrderDetail> {
  const [row] = await db
    .select({ o: orders, deviceCode: devices.code, tableName: tables.name })
    .from(orders)
    .innerJoin(devices, eq(devices.id, orders.deviceId))
    .leftJoin(tables, eq(tables.id, orders.tableId))
    .where(
      and(
        eq(orders.id, id),
        eq(orders.tenantId, auth.tenantId),
        isNull(orders.deletedAt),
        auth.branchId ? eq(orders.branchId, auth.branchId) : undefined,
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'Order not found');
  const [agg] = await loadAggregates(db, auth.tenantId, [row.o]);
  const payRows = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, auth.tenantId),
        eq(payments.orderId, id),
        isNull(payments.deletedAt),
      ),
    )
    .orderBy(asc(payments.createdAt), asc(payments.id));
  const invRows = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, auth.tenantId),
        eq(invoices.orderId, id),
        isNull(invoices.deletedAt),
      ),
    )
    .orderBy(asc(invoices.counter));
  const invoiceNumber = invRows.find((i) => i.type === 'simplified')?.invoiceNumber ?? null;
  const lines = agg?.lines ?? [];
  const listItem: OrderListItem = {
    ...toOrderDto(row.o),
    deviceCode: row.deviceCode,
    tableName: row.tableName,
    lineCount: lines.length,
    invoiceNumber,
  };
  const invoiceItems: InvoiceListItem[] = invRows.map((i) =>
    toInvoiceListItem(i, {
      deviceCode: row.deviceCode,
      orderTicketNo: row.o.ticketNo,
      orderType: row.o.type,
    }),
  );
  return { order: listItem, lines, payments: payRows.map(toPaymentDto), invoices: invoiceItems };
}
