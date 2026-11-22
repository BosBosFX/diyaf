import {
  computeShiftReport,
  expectedCash,
  shiftReportSchema,
  type CashMovementDto,
  type ReportUser,
  type ShiftDetail,
  type ShiftListItem,
  type ShiftsPage,
  type ShiftsQuery,
} from '@diyaf/shared';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Db, DbOrTx } from '../../db/client';
import { cashMovements, devices, invoices, orders, payments, shifts, users } from '../../db/schema';
import { makeIdCursor, parseIdCursor } from '../../lib/cursor';
import { resolveReportBranch } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { toInvoiceDto, toOrderDto, toPaymentDto } from '../../services/sales-dto';

type ShiftRow = typeof shifts.$inferSelect;
type CashRow = typeof cashMovements.$inferSelect;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toCashMovementDto(r: CashRow): CashMovementDto {
  return {
    id: r.id,
    branchId: r.branchId,
    deviceId: r.deviceId,
    shiftId: r.shiftId,
    userId: r.userId,
    type: r.type as CashMovementDto['type'],
    amount: r.amount,
    reason: r.reason,
    approvedBy: r.approvedBy,
    businessDate: r.businessDate,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Users of the tenant as report names ('—' when unknown), keyed by id. */
async function loadUserNames(
  db: DbOrTx,
  tenantId: string,
  ids: readonly (string | null)[],
): Promise<Map<string, ReportUser>> {
  const unique = [...new Set(ids.filter((i): i is string => i !== null))];
  const out = new Map<string, ReportUser>();
  if (unique.length === 0) return out;
  const rows = await db
    .select({ id: users.id, nameAr: users.nameAr, nameEn: users.nameEn })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, unique)));
  for (const r of rows) out.set(r.id, r);
  return out;
}

const unknownUser = (id: string): ReportUser => ({ id, nameAr: '—', nameEn: '—' });

/** List items for a set of shift rows: joins, invoice totals and the server's expected cash. */
async function toListItems(
  db: DbOrTx,
  tenantId: string,
  rows: ShiftRow[],
): Promise<ShiftListItem[]> {
  if (rows.length === 0) return [];
  const shiftIds = rows.map((r) => r.id);
  const devRows = await db
    .select({ id: devices.id, code: devices.code })
    .from(devices)
    .where(
      and(
        eq(devices.tenantId, tenantId),
        inArray(devices.id, [...new Set(rows.map((r) => r.deviceId))]),
      ),
    );
  const names = await loadUserNames(
    db,
    tenantId,
    rows.flatMap((r) => [r.openedBy, r.closedBy, r.closeApprovedBy]),
  );
  const totals = await db
    .select({
      shiftId: invoices.shiftId,
      n: sql<number>`count(*)`.mapWith(Number),
      total: sql<number>`coalesce(sum(${invoices.total}), 0)`.mapWith(Number),
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, tenantId),
        inArray(invoices.shiftId, shiftIds),
        eq(invoices.type, 'simplified'),
        isNull(invoices.deletedAt),
      ),
    )
    .groupBy(invoices.shiftId);
  const pays = await db
    .select({
      shiftId: payments.shiftId,
      kind: payments.kind,
      method: payments.method,
      amount: payments.amount,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, tenantId),
        inArray(payments.shiftId, shiftIds),
        isNull(payments.deletedAt),
      ),
    );
  const moves = await db
    .select({
      shiftId: cashMovements.shiftId,
      type: cashMovements.type,
      amount: cashMovements.amount,
    })
    .from(cashMovements)
    .where(
      and(
        eq(cashMovements.tenantId, tenantId),
        inArray(cashMovements.shiftId, shiftIds),
        isNull(cashMovements.deletedAt),
      ),
    );
  const codeOf = new Map(devRows.map((d) => [d.id, d.code]));
  const totalOf = new Map(totals.map((t) => [t.shiftId, t]));
  const user = (id: string) => names.get(id) ?? unknownUser(id);
  return rows.map((r) => ({
    id: r.id,
    branchId: r.branchId,
    deviceId: r.deviceId,
    status: r.status as ShiftListItem['status'],
    businessDate: r.businessDate,
    openedBy: r.openedBy,
    openedAt: r.openedAt.toISOString(),
    openingFloat: r.openingFloat as number,
    closedBy: r.closedBy,
    closedAt: iso(r.closedAt),
    expectedCash: r.expectedCash,
    countedCash: r.countedCash,
    variance: r.variance,
    closeApprovedBy: r.closeApprovedBy,
    version: r.version,
    deviceCode: codeOf.get(r.deviceId) ?? '',
    openedByUser: user(r.openedBy),
    closedByUser: r.closedBy ? user(r.closedBy) : null,
    closeApprovedByUser: r.closeApprovedBy ? user(r.closeApprovedBy) : null,
    invoiceCount: totalOf.get(r.id)?.n ?? 0,
    salesTotal: totalOf.get(r.id)?.total ?? 0,
    serverExpectedCash: expectedCash({
      shiftId: r.id,
      openingFloat: r.openingFloat as number,
      payments: pays
        .filter((p) => p.shiftId === r.id)
        .map((p) => ({
          shiftId: p.shiftId,
          kind: p.kind as 'payment' | 'refund',
          method: p.method as 'cash' | 'card',
          amount: p.amount as number,
        })),
      cashMovements: moves
        .filter((m) => m.shiftId === r.id)
        .map((m) => ({
          shiftId: m.shiftId,
          type: m.type as 'in' | 'out',
          amount: m.amount as number,
        })),
    }),
  }));
}

/** GET /shifts (§12.5): BO, branch via resolveReportBranch (all branches for a tenant-wide actor without branchId), keyset on id DESC. */
export async function listShifts(db: Db, auth: UserAuth, q: ShiftsQuery): Promise<ShiftsPage> {
  const branchId = await resolveReportBranch(db, auth, q.branchId);
  const after = parseIdCursor(q.cursor);
  const rows = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, auth.tenantId),
        branchId ? eq(shifts.branchId, branchId) : undefined,
        isNull(shifts.deletedAt),
        q.from ? gte(shifts.businessDate, q.from) : undefined,
        q.to ? lte(shifts.businessDate, q.to) : undefined,
        q.status ? eq(shifts.status, q.status) : undefined,
        q.deviceId ? eq(shifts.deviceId, q.deviceId) : undefined,
        after ? lt(shifts.id, after) : undefined,
      ),
    )
    .orderBy(desc(shifts.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: await toListItems(db, auth.tenantId, page),
    nextCursor: rows.length > q.limit && last ? makeIdCursor(last.id) : null,
  };
}

/** GET /shifts/:id: the stored Z, a server-computed X over the server's rows, and the movements. */
export async function getShiftDetail(db: Db, auth: UserAuth, id: string): Promise<ShiftDetail> {
  const [row] = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.id, id),
        eq(shifts.tenantId, auth.tenantId),
        isNull(shifts.deletedAt),
        auth.branchId ? eq(shifts.branchId, auth.branchId) : undefined,
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'Shift not found');
  const [item] = await toListItems(db, auth.tenantId, [row]);
  if (!item) throw new AppError('NOT_FOUND', 'Shift not found');

  const [orderRows, invRows, payRows, cashRows] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(
        and(eq(orders.tenantId, auth.tenantId), eq(orders.shiftId, id), isNull(orders.deletedAt)),
      ),
    db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.tenantId, auth.tenantId),
          eq(invoices.shiftId, id),
          isNull(invoices.deletedAt),
        ),
      )
      .orderBy(asc(invoices.counter)),
    db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.tenantId, auth.tenantId),
          eq(payments.shiftId, id),
          isNull(payments.deletedAt),
        ),
      )
      .orderBy(asc(payments.createdAt), asc(payments.id)),
    db
      .select()
      .from(cashMovements)
      .where(
        and(
          eq(cashMovements.tenantId, auth.tenantId),
          eq(cashMovements.shiftId, id),
          isNull(cashMovements.deletedAt),
        ),
      )
      .orderBy(asc(cashMovements.createdAt), asc(cashMovements.id)),
  ]);
  const names = await loadUserNames(db, auth.tenantId, [
    row.openedBy,
    ...invRows.map((i) => i.receivedBy),
    ...payRows.map((p) => p.receivedBy),
    ...cashRows.flatMap((c) => [c.userId, c.approvedBy]),
  ]);
  const cashDtos = cashRows.map(toCashMovementDto);
  const serverReport = computeShiftReport({
    kind: 'x',
    shift: {
      id: row.id,
      branchId: row.branchId,
      deviceId: row.deviceId,
      businessDate: row.businessDate,
      openedAt: row.openedAt.toISOString(),
      openedBy: row.openedBy,
      openingFloat: row.openingFloat as number,
    },
    deviceCode: item.deviceCode,
    orders: orderRows.map(toOrderDto),
    invoices: invRows.map(toInvoiceDto),
    payments: payRows.map(toPaymentDto),
    cashMovements: cashDtos,
    users: names,
    generatedAt: new Date().toISOString(),
  });
  const z = row.zSummary ? shiftReportSchema.safeParse(row.zSummary) : null;
  return {
    shift: item,
    zReport: z?.success ? z.data : null,
    serverReport,
    cashMovements: cashDtos,
  };
}
