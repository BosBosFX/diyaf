import type { InvoiceDetail, InvoiceListItem, InvoicesPage, InvoicesQuery } from '@diyaf/shared';
import { and, asc, desc, eq, gte, isNull, lt, lte } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { devices, invoices, orders, payments } from '../../db/schema';
import { makeIdCursor, parseIdCursor } from '../../lib/cursor';
import { resolveReportBranch } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { toInvoiceListItem, toPaymentDto } from '../../services/sales-dto';
import { loadAggregates } from '../orders/service';

const selection = {
  i: invoices,
  deviceCode: devices.code,
  ticketNo: orders.ticketNo,
  orderType: orders.type,
};

export async function listInvoices(
  db: Db,
  auth: UserAuth,
  q: InvoicesQuery,
): Promise<InvoicesPage> {
  const branchId = await resolveReportBranch(db, auth, q.branchId);
  const after = parseIdCursor(q.cursor);
  const rows = await db
    .select(selection)
    .from(invoices)
    .innerJoin(devices, eq(devices.id, invoices.deviceId))
    .innerJoin(orders, eq(orders.id, invoices.orderId))
    .where(
      and(
        eq(invoices.tenantId, auth.tenantId),
        branchId ? eq(invoices.branchId, branchId) : undefined,
        isNull(invoices.deletedAt),
        q.from ? gte(invoices.businessDate, q.from) : undefined,
        q.to ? lte(invoices.businessDate, q.to) : undefined,
        q.type ? eq(invoices.type, q.type) : undefined,
        q.deviceId ? eq(invoices.deviceId, q.deviceId) : undefined,
        q.chainOk ? eq(invoices.chainOk, q.chainOk === 'true') : undefined,
        after ? lt(invoices.id, after) : undefined,
      ),
    )
    .orderBy(desc(invoices.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) =>
      toInvoiceListItem(r.i, {
        deviceCode: r.deviceCode,
        orderTicketNo: r.ticketNo,
        orderType: r.orderType,
      }),
    ),
    nextCursor: rows.length > q.limit && last ? makeIdCursor(last.i.id) : null,
  };
}

export async function getInvoiceDetail(db: Db, auth: UserAuth, id: string): Promise<InvoiceDetail> {
  const [row] = await db
    .select({ ...selection, order: orders })
    .from(invoices)
    .innerJoin(devices, eq(devices.id, invoices.deviceId))
    .innerJoin(orders, eq(orders.id, invoices.orderId))
    .where(
      and(
        eq(invoices.id, id),
        eq(invoices.tenantId, auth.tenantId),
        isNull(invoices.deletedAt),
        auth.branchId ? eq(invoices.branchId, auth.branchId) : undefined,
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'Invoice not found');
  const extra = {
    deviceCode: row.deviceCode,
    orderTicketNo: row.ticketNo,
    orderType: row.orderType,
  };
  const [aggregate] = await loadAggregates(db, auth.tenantId, [row.order]);
  const payRows = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, auth.tenantId),
        eq(payments.invoiceId, id),
        isNull(payments.deletedAt),
      ),
    )
    .orderBy(asc(payments.createdAt), asc(payments.id));
  // simplified invoice -> its credit note; credit note -> its original
  const [relatedRow] = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, auth.tenantId),
        isNull(invoices.deletedAt),
        row.i.type === 'credit_note' && row.i.originalInvoiceId
          ? eq(invoices.id, row.i.originalInvoiceId)
          : eq(invoices.originalInvoiceId, row.i.id),
      ),
    )
    .limit(1);
  const related: InvoiceListItem | null = relatedRow ? toInvoiceListItem(relatedRow, extra) : null;
  if (!aggregate) throw new AppError('NOT_FOUND', 'Order not found');
  return {
    invoice: toInvoiceListItem(row.i, extra),
    order: aggregate,
    payments: payRows.map(toPaymentDto),
    related,
  };
}
