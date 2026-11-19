import {
  expectedCash,
  type CashMovementCreatePayload,
  type ShiftClosePayload,
} from '@diyaf/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { cashMovements, orders, payments, shifts } from '../../db/schema';
import {
  assertOpenShift,
  assertUsers,
  OpRejected,
  postWithWarning,
  toDate,
  type OpOutcome,
  type OpWarning,
  type PushCtx,
} from './push-support';

// ───────────────────────────── shift.close (§12.4, decision #91) ─────────────────────────────

export async function applyShiftClose(
  tx: Tx,
  ctx: PushCtx,
  p: ShiftClosePayload,
): Promise<OpOutcome> {
  const [s] = await tx
    .select()
    .from(shifts)
    .where(and(eq(shifts.id, p.id), eq(shifts.tenantId, ctx.tenantId)))
    .for('update')
    .limit(1);
  if (!s) throw new OpRejected('NOT_FOUND', 'shift not found');
  if (s.deviceId !== ctx.deviceId || s.branchId !== ctx.branchId)
    throw new OpRejected('DEVICE_MISMATCH', 'shift belongs to another device');
  if (s.status === 'closed' || p.version <= s.version)
    return { status: 'stale', serverVersion: s.version, events: [] };
  if (p.zSummary.deviceId !== ctx.deviceId || p.zSummary.branchId !== ctx.branchId)
    throw new OpRejected('DEVICE_MISMATCH', 'zSummary deviceId/branchId do not match the token');

  // Cash-control records created offline: only existence in the tenant is hard (#91).
  const warnings: OpWarning[] = [];
  await assertUsers(tx, ctx, [p.closedBy], { pos: true, liveActive: true }, 'closedBy', warnings);
  await assertUsers(
    tx,
    ctx,
    [p.closeApprovedBy],
    { approver: true, liveActive: true },
    'closeApprovedBy',
    warnings,
  );

  const [active] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, ctx.tenantId),
        eq(orders.shiftId, s.id),
        isNull(orders.deletedAt),
        inArray(orders.status, ['open', 'held', 'billed']),
      ),
    );
  if ((active?.n ?? 0) > 0)
    warnings.push({
      code: 'ACTIVE_ORDERS_AT_CLOSE',
      field: 'shiftId',
      detail: String(active?.n ?? 0),
    });

  const serverExpected = await serverExpectedCash(tx, ctx.tenantId, s.id, s.openingFloat);
  if (serverExpected !== p.expectedCash)
    warnings.push({
      code: 'EXPECTED_CASH_DIFFERS',
      field: 'expectedCash',
      detail: `server=${serverExpected} device=${p.expectedCash}`,
    });
  if (p.zSummary.businessDate !== s.businessDate)
    warnings.push({
      code: 'BUSINESS_DATE_MISMATCH',
      field: 'zSummary.businessDate',
      detail: `${p.zSummary.businessDate} != shift ${s.businessDate}`,
    });

  await tx
    .update(shifts)
    .set({
      status: 'closed',
      closedBy: p.closedBy,
      closedAt: toDate(p.closedAt),
      expectedCash: p.expectedCash,
      countedCash: p.countedCash,
      variance: p.variance,
      closeApprovedBy: p.closeApprovedBy,
      zSummary: p.zSummary,
      version: p.version,
    })
    .where(and(eq(shifts.id, s.id), eq(shifts.tenantId, ctx.tenantId)));
  if (p.countedCash > 0)
    await postWithWarning(tx, ctx, { sourceType: 'shift_close', shiftId: s.id }, warnings);
  if (p.variance !== 0)
    await postWithWarning(tx, ctx, { sourceType: 'shift_variance', shiftId: s.id }, warnings);
  return {
    status: 'applied',
    warnings,
    events: [
      {
        type: 'shift.closed',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        shiftId: s.id,
        deviceId: ctx.deviceId,
      },
    ],
  };
}

/** Shared expectedCash over the SERVER's rows of the shift (warning only, decision #89). */
export async function serverExpectedCash(
  tx: Tx,
  tenantId: string,
  shiftId: string,
  openingFloat: number,
): Promise<number> {
  const pays = await tx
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
        eq(payments.shiftId, shiftId),
        isNull(payments.deletedAt),
      ),
    );
  const moves = await tx
    .select({
      shiftId: cashMovements.shiftId,
      type: cashMovements.type,
      amount: cashMovements.amount,
    })
    .from(cashMovements)
    .where(
      and(
        eq(cashMovements.tenantId, tenantId),
        eq(cashMovements.shiftId, shiftId),
        isNull(cashMovements.deletedAt),
      ),
    );
  return expectedCash({
    shiftId,
    openingFloat,
    payments: pays.map((x) => ({
      ...x,
      kind: x.kind as 'payment' | 'refund',
      method: x.method as 'cash' | 'card',
    })),
    cashMovements: moves.map((x) => ({ ...x, type: x.type as 'in' | 'out' })),
  });
}

// ───────────────────────────── cash_movement.create (§12.4) ─────────────────────────────

export async function applyCashMovementCreate(
  tx: Tx,
  ctx: PushCtx,
  p: CashMovementCreatePayload,
): Promise<OpOutcome> {
  const [prev] = await tx
    .select({ tenantId: cashMovements.tenantId, deviceId: cashMovements.deviceId })
    .from(cashMovements)
    .where(eq(cashMovements.id, p.id))
    .limit(1);
  if (prev) {
    if (prev.tenantId !== ctx.tenantId || prev.deviceId !== ctx.deviceId)
      throw new OpRejected('DEVICE_MISMATCH', 'cash movement belongs to another device');
    return { status: 'stale', events: [] };
  }
  const warnings: OpWarning[] = [];
  const shiftDate = await assertOpenShift(tx, ctx, p.shiftId, { allowClosed: warnings });
  await assertUsers(tx, ctx, [p.userId], { pos: true, liveActive: true }, 'userId', warnings);
  await assertUsers(
    tx,
    ctx,
    [p.approvedBy],
    { approver: true, liveActive: true },
    'approvedBy',
    warnings,
  );
  if (p.businessDate !== shiftDate)
    warnings.push({
      code: 'BUSINESS_DATE_MISMATCH',
      field: 'businessDate',
      detail: `${p.businessDate} != shift ${shiftDate}`,
    });

  await tx.insert(cashMovements).values({
    id: p.id,
    tenantId: ctx.tenantId,
    createdAt: toDate(p.createdAt),
    branchId: ctx.branchId,
    deviceId: ctx.deviceId,
    shiftId: p.shiftId,
    userId: p.userId,
    type: p.type,
    amount: p.amount,
    reason: p.reason,
    approvedBy: p.approvedBy,
    businessDate: p.businessDate,
  });
  await postWithWarning(
    tx,
    ctx,
    { sourceType: p.type === 'in' ? 'cash_in' : 'cash_out', cashMovementId: p.id },
    warnings,
  );
  return {
    status: 'applied',
    warnings,
    events: [
      {
        type: 'cash_movement.created',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        shiftId: p.shiftId,
        cashMovementId: p.id,
      },
    ],
  };
}
