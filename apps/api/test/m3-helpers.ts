import {
  closeVariance,
  computeShiftReport,
  expectedCash,
  newId,
  type CashMovementDto,
  type InvoiceDto,
  type OrderDto,
  type PaymentDto,
  type ShiftClosePayload,
} from '@diyaf/shared';
import { BUSINESS_DATE, nowIso, type Fixture } from './m2-helpers';

/** Cash movement payload (no branchId/deviceId: they come from the token). */
export function makeCash(
  f: Fixture,
  o: {
    id?: string;
    shiftId?: string;
    type?: 'in' | 'out';
    amount?: number;
    userId?: string;
    approvedBy?: string | null;
    businessDate?: string;
    createdAt?: string;
  } = {},
) {
  const type = o.type ?? 'in';
  return {
    id: o.id ?? newId(),
    shiftId: o.shiftId ?? f.shiftId,
    userId: o.userId ?? f.tenant.cashierId,
    type,
    amount: o.amount ?? 1000,
    reason: type === 'in' ? 'float top-up' : 'supplier cash',
    approvedBy: o.approvedBy === undefined ? (type === 'out' ? f.managerId : null) : o.approvedBy,
    businessDate: o.businessDate ?? BUSINESS_DATE,
    createdAt: o.createdAt ?? nowIso(),
  };
}

/**
 * A consistent shift.close payload built entirely with shared code (computeShiftReport 'z').
 * `movements` are the cash movements the DEVICE knows (they decide expectedCash).
 */
export function makeClose(
  f: Fixture,
  o: {
    shiftId?: string;
    counted?: number;
    openingFloat?: number;
    movements?: ReturnType<typeof makeCash>[];
    orders?: OrderDto[];
    invoices?: InvoiceDto[];
    payments?: PaymentDto[];
    approvedBy?: string | null;
    closedBy?: string;
    version?: number;
    businessDate?: string;
    deviceId?: string;
  } = {},
): ShiftClosePayload {
  const shiftId = o.shiftId ?? f.shiftId;
  const openingFloat = o.openingFloat ?? 50000;
  const deviceId = o.deviceId ?? f.dev.id;
  const movements: CashMovementDto[] = (o.movements ?? []).map((m) => ({
    ...m,
    type: m.type,
    branchId: f.tenant.branchId,
    deviceId,
  }));
  const pays = o.payments ?? [];
  const expected = expectedCash({
    shiftId,
    openingFloat,
    payments: pays,
    cashMovements: movements,
  });
  const counted = o.counted ?? expected;
  const { variance, needsApproval } = closeVariance(expected, counted);
  const approvedBy =
    o.approvedBy === undefined ? (needsApproval ? f.managerId : null) : o.approvedBy;
  const closedBy = o.closedBy ?? f.tenant.cashierId;
  const closedAt = nowIso();
  const users = new Map([
    [f.tenant.cashierId, { nameAr: 'كاشير', nameEn: 'Cashier' }],
    [f.managerId, { nameAr: 'مدير', nameEn: 'Manager' }],
  ]);
  const zSummary = computeShiftReport({
    kind: 'z',
    shift: {
      id: shiftId,
      branchId: f.tenant.branchId,
      deviceId,
      businessDate: o.businessDate ?? BUSINESS_DATE,
      openedAt: nowIso(),
      openedBy: f.tenant.cashierId,
      openingFloat,
    },
    deviceCode: f.dev.code,
    orders: o.orders ?? [],
    invoices: o.invoices ?? [],
    payments: pays,
    cashMovements: movements,
    users,
    generatedAt: closedAt,
    close: { closedBy, closedAt, countedCash: counted, closeApprovedBy: approvedBy },
  });
  return {
    id: shiftId,
    closedBy,
    closedAt,
    expectedCash: expected,
    countedCash: counted,
    variance,
    closeApprovedBy: approvedBy,
    zSummary,
    version: o.version ?? 2,
  };
}
