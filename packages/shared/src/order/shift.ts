import {
  ORDER_TYPES,
  PAYMENT_METHODS,
  type OrderType,
  type PaymentMethod,
  type ShiftReportKind,
} from '../constants';
import { toInstant } from '../internal/instant';
import { assertHalalas, roundHalfUpDiv, type Halalas } from '../money';
import {
  SHIFT_REPORT_MAX_MOVEMENTS,
  type ReportUser,
  type ShiftReport,
} from '../schemas/shift-report';
import type { CashMovementDto, InvoiceDto, OrderDto, PaymentDto, ShiftDto } from '../schemas/sales';

/*
 * Shift cash and X/Z report math (M3.3a, accounting-zatca-specialist). ARCHITECTURE §12.3.
 * Same code on the POS (X live, Z at close, offline) and on the server (GET /shifts/:id
 * diagnostic, expected-cash warning on shift.close). Pure, synchronous, integers only.
 * Every function FILTERS its rows by shiftId itself, so callers may pass extra rows.
 *
 * Policies (decided here, see shift.test.ts for worked examples):
 *  - Cash is counted at its APPLIED amount (tendered − change). Change handed back never enters
 *    the drawer total; tendered/changeGiven are informational only.
 *  - Refunds belong to the shift that ISSUED the credit note (its payments carry that shiftId),
 *    not to the shift of the original sale. The original sale stays in its own shift's sales.
 *  - No rounding happens in this file except averageTicket (roundHalfUpDiv, half away from zero).
 *    Every other figure is an exact integer sum of stored, already-rounded document amounts, so
 *    the report reconciles to the halala: Σ payments.net = sales.total − refunds.total when every
 *    document of the shift is fully paid/refunded (zero-total orders have no payment rows).
 *  - Ordering is deterministic (instants via Date.parse, then ids; names by UTF-16 code units,
 *    not locale collation), so the POS and the server produce identical reports from equal rows.
 */

/** Rows that move the drawer. */
export type ExpectedCashInput = {
  shiftId: string;
  openingFloat: Halalas;
  payments: readonly Pick<PaymentDto, 'shiftId' | 'kind' | 'method' | 'amount'>[];
  cashMovements: readonly Pick<CashMovementDto, 'shiftId' | 'type' | 'amount'>[];
};

/**
 * Expected cash in the drawer (signed halalas):
 *   openingFloat
 *   + Σ amount of payments with shiftId = shift, kind 'payment', method 'cash'
 *       (amount is what was applied to the order = tendered − changeGiven; change never counts)
 *   − Σ amount of payments with shiftId = shift, kind 'refund', method 'cash'
 *       (credit notes issued in THIS shift, even for sales of an earlier shift)
 *   + Σ amount of cash movements with shiftId = shift, type 'in'
 *   − Σ amount of cash movements with shiftId = shift, type 'out'.
 * Card payments/refunds never count. May be negative (more paid out than held).
 */
export function expectedCash(input: ExpectedCashInput): number {
  return cashBreakdown(input).expected;
}

type CashBreakdown = {
  sales: Halalas;
  refunds: Halalas;
  cashIn: Halalas;
  cashOut: Halalas;
  expected: number;
};

function cashBreakdown(input: ExpectedCashInput): CashBreakdown {
  assertHalalas(input.openingFloat, 'openingFloat');
  let sales = 0;
  let refunds = 0;
  let cashIn = 0;
  let cashOut = 0;
  for (const p of input.payments) {
    if (p.shiftId !== input.shiftId || p.method !== 'cash') continue;
    assertHalalas(p.amount, 'payment.amount');
    if (p.kind === 'payment') sales += p.amount;
    else refunds += p.amount;
  }
  for (const m of input.cashMovements) {
    if (m.shiftId !== input.shiftId) continue;
    assertHalalas(m.amount, 'cashMovement.amount');
    if (m.type === 'in') cashIn += m.amount;
    else cashOut += m.amount;
  }
  const expected = input.openingFloat + sales - refunds + cashIn - cashOut;
  return { sales, refunds, cashIn, cashOut, expected };
}

/** Display names snapshotted into the report. */
export type ReportUserLookup = ReadonlyMap<string, { nameAr: string; nameEn: string }>;

export type ShiftReportInput = {
  kind: ShiftReportKind;
  /**
   * The shift as stored. The POS computes X for its open shift and Z from the still-open shift at
   * close; the server computes an X for any shift (GET /shifts/:id serverReport).
   */
  shift: Pick<
    ShiftDto,
    'id' | 'branchId' | 'deviceId' | 'businessDate' | 'openedAt' | 'openedBy' | 'openingFloat'
  >;
  /** devices.code of shift.deviceId. */
  deviceCode: string;
  /** Orders of the shift, any status (extra rows are filtered out by shiftId). */
  orders: readonly OrderDto[];
  /** Invoices and credit notes (filtered by invoice.shiftId). */
  invoices: readonly InvoiceDto[];
  /** Payments and refunds (filtered by payment.shiftId). */
  payments: readonly PaymentDto[];
  /** Cash movements (filtered by shiftId). */
  cashMovements: readonly CashMovementDto[];
  /** Names for openedBy/closedBy/approvers/cashiers; a missing id prints as '—' (both languages). */
  users: ReportUserLookup;
  /** Device clock ISO; for a Z it must equal close.closedAt. */
  generatedAt: string;
  /** Required iff kind 'z'. */
  close?: {
    closedBy: string;
    closedAt: string;
    countedCash: Halalas;
    /** Required iff countedCash ≠ expected (the caller checks the PIN first). */
    closeApprovedBy: string | null;
  };
};

/** Printed for a user id that is not in the lookup (or has an empty name). */
const UNKNOWN_NAME = '—';
/** reportUserSchema name limit. */
const REPORT_NAME_MAX = 80;

function reportName(name: string | undefined): string {
  const n = (name ?? '').trim();
  if (n === '') return UNKNOWN_NAME;
  if (n.length <= REPORT_NAME_MAX) return n;
  let cut = n.slice(0, REPORT_NAME_MAX);
  // never leave half of a surrogate pair at the end
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

function reportUser(users: ReportUserLookup, id: string): ReportUser {
  const u = users.get(id);
  return { id, nameAr: reportName(u?.nameAr), nameEn: reportName(u?.nameEn) };
}

function instantMs(iso: string): number {
  return toInstant(iso).getTime();
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Builds the X or Z report (schema `shiftReportSchema`; the result must parse). Semantics:
 *  - sales: simplified invoices with shiftId = shift (one per paid order; a later refund does not
 *    remove it): count, Σ grossTotal → gross, Σ discountTotal → discounts, Σ total, Σ vatTotal,
 *    Σ netTotal.
 *  - refunds: credit notes with shiftId = shift: count, Σ total, Σ vatTotal, Σ netTotal.
 *  - netSales = sales − refunds per field (signed).
 *  - orders (orderId's shift = shift): paid = status paid|refunded; cancelled and Σ total of
 *    cancelled; active = open|held|billed; averageTicket = roundHalfUpDiv(sales.total, sales.count)
 *    (0 when no sales).
 *  - byOrderType: ORDER_TYPES order; each simplified invoice counted under its order's type
 *    (order looked up by invoice.orderId among `orders`; an invoice whose order is missing is
 *    counted under 'takeaway' — cannot happen on a consistent device).
 *  - payments: PAYMENT_METHODS order; kind 'payment' → count/amount, kind 'refund' →
 *    refundCount/refunds, net = amount − refunds.
 *  - cash: openingFloat; sales/refunds = cash payment/refund amounts; cashIn/cashOut; expected =
 *    expectedCash(...); tendered/changeGiven = Σ over cash payments (kind payment).
 *    Z: counted = close.countedCash, variance = counted − expected. X: counted/variance null.
 *  - cashMovements: by createdAt then id; first SHIFT_REPORT_MAX_MOVEMENTS rows; user/approvedBy
 *    resolved through `users`.
 *  - documents: invoices AND credit notes of the shift by counter: first/last invoiceNumber, count.
 *  - byCashier: simplified invoices grouped by receivedBy: count, Σ total; total desc then nameAr.
 *  - Z: closedAt/closedBy/closeApprovedBy from `close`; X: all null.
 * @throws RangeError when kind 'z' and `close` is missing (or 'x' with `close`), when
 *   close.closedAt ≠ generatedAt, or when closeApprovedBy is set iff variance = 0 is violated.
 *
 * Implementation notes: byCashier ties (same total and nameAr) fall back to the user id; documents
 * ties on counter (impossible on a healthy chain) fall back to the invoice id. Amount fields are
 * checked to be safe integers (RangeError otherwise); the document-level identities
 * (total = gross − discount = net + vat) are trusted from the zod-validated rows.
 */
export function computeShiftReport(input: ShiftReportInput): ShiftReport {
  const { kind, shift, users, close } = input;
  if (kind === 'z' && !close) throw new RangeError('computeShiftReport: kind z requires `close`');
  if (kind === 'x' && close)
    throw new RangeError('computeShiftReport: kind x must not have `close`');
  instantMs(input.generatedAt);
  if (close) {
    if (close.closedAt !== input.generatedAt) {
      throw new RangeError('computeShiftReport: close.closedAt must equal generatedAt');
    }
    assertHalalas(close.countedCash, 'countedCash');
    if (close.countedCash < 0) throw new RangeError('countedCash must not be negative');
  }

  const shiftId = shift.id;
  const orders = input.orders.filter((o) => o.shiftId === shiftId);
  const docs = input.invoices.filter((v) => v.shiftId === shiftId);
  const payments = input.payments.filter((p) => p.shiftId === shiftId);
  const movements = input.cashMovements.filter((m) => m.shiftId === shiftId);
  const simplified = docs.filter((v) => v.type === 'simplified');
  const credits = docs.filter((v) => v.type === 'credit_note');

  // ── sales, refunds, net ──
  const sales = { count: 0, gross: 0, discounts: 0, total: 0, vat: 0, net: 0 };
  for (const v of simplified) {
    assertDocAmounts(v);
    sales.count += 1;
    sales.gross += v.grossTotal;
    sales.discounts += v.discountTotal;
    sales.total += v.total;
    sales.vat += v.vatTotal;
    sales.net += v.netTotal;
  }
  const refunds = { count: 0, total: 0, vat: 0, net: 0 };
  for (const v of credits) {
    assertDocAmounts(v);
    refunds.count += 1;
    refunds.total += v.total;
    refunds.vat += v.vatTotal;
    refunds.net += v.netTotal;
  }
  const netSales = {
    total: sales.total - refunds.total,
    vat: sales.vat - refunds.vat,
    net: sales.net - refunds.net,
  };

  // ── orders ──
  let paid = 0;
  let cancelled = 0;
  let cancelledTotal = 0;
  let active = 0;
  for (const o of orders) {
    switch (o.status) {
      case 'paid':
      case 'refunded':
        paid += 1;
        break;
      case 'cancelled':
        assertHalalas(o.total, 'order.total');
        cancelled += 1;
        cancelledTotal += o.total;
        break;
      default:
        active += 1;
    }
  }
  const averageTicket = sales.count === 0 ? 0 : roundHalfUpDiv(sales.total, sales.count);

  // ── by order type (lookup among ALL given orders: the invoice is the filter) ──
  const orderTypeById = new Map<string, OrderType>();
  for (const o of input.orders) orderTypeById.set(o.id, o.type);
  const typeRows = new Map<OrderType, { count: number; total: number }>(
    ORDER_TYPES.map((t) => [t, { count: 0, total: 0 }]),
  );
  for (const v of simplified) {
    const row = typeRows.get(orderTypeById.get(v.orderId) ?? 'takeaway');
    if (row) {
      row.count += 1;
      row.total += v.total;
    }
  }
  const byOrderType = ORDER_TYPES.map((type) => ({ type, ...(typeRows.get(type) ?? zeroRow()) }));

  // ── payments by method ──
  const methodRows = new Map<
    PaymentMethod,
    { count: number; amount: number; refundCount: number; refunds: number }
  >(PAYMENT_METHODS.map((m) => [m, { count: 0, amount: 0, refundCount: 0, refunds: 0 }]));
  let tendered = 0;
  let changeGiven = 0;
  for (const p of payments) {
    assertHalalas(p.amount, 'payment.amount');
    const row = methodRows.get(p.method);
    if (!row) continue;
    if (p.kind === 'payment') {
      row.count += 1;
      row.amount += p.amount;
      if (p.method === 'cash') {
        const change = p.changeGiven ?? 0;
        tendered += p.tendered ?? p.amount + change;
        changeGiven += change;
      }
    } else {
      row.refundCount += 1;
      row.refunds += p.amount;
    }
  }
  const paymentRows = PAYMENT_METHODS.map((method) => {
    const r = methodRows.get(method) ?? { count: 0, amount: 0, refundCount: 0, refunds: 0 };
    return { method, ...r, net: r.amount - r.refunds };
  });

  // ── cash drawer ──
  const cb = cashBreakdown({
    shiftId,
    openingFloat: shift.openingFloat,
    payments,
    cashMovements: movements,
  });
  let counted: number | null = null;
  let variance: number | null = null;
  if (close) {
    const v = closeVariance(cb.expected, close.countedCash);
    counted = close.countedCash;
    variance = v.variance;
    if (v.needsApproval !== (close.closeApprovedBy !== null)) {
      throw new RangeError(
        v.needsApproval
          ? `computeShiftReport: variance ${v.variance} requires closeApprovedBy`
          : 'computeShiftReport: closeApprovedBy must be null when variance is 0',
      );
    }
  }

  // ── cash movements list ──
  const movementList = movements
    .map((m) => ({ m, t: instantMs(m.createdAt) }))
    .sort((a, b) => a.t - b.t || cmp(a.m.id, b.m.id))
    .slice(0, SHIFT_REPORT_MAX_MOVEMENTS)
    .map(({ m }) => ({
      id: m.id,
      type: m.type,
      amount: m.amount,
      reason: m.reason,
      createdAt: m.createdAt,
      user: reportUser(users, m.userId),
      approvedBy: m.approvedBy === null ? null : reportUser(users, m.approvedBy),
    }));

  // ── documents (both types, by counter) ──
  const byCounter = [...docs].sort((a, b) => a.counter - b.counter || cmp(a.id, b.id));
  const documents = {
    first: byCounter[0]?.invoiceNumber ?? null,
    last: byCounter[byCounter.length - 1]?.invoiceNumber ?? null,
    count: byCounter.length,
  };

  // ── by cashier (simplified invoices by receivedBy) ──
  const cashierRows = new Map<string, { count: number; total: number }>();
  for (const v of simplified) {
    const row = cashierRows.get(v.receivedBy) ?? zeroRow();
    row.count += 1;
    row.total += v.total;
    cashierRows.set(v.receivedBy, row);
  }
  const byCashier = [...cashierRows.entries()]
    .map(([id, r]) => ({ user: reportUser(users, id), count: r.count, total: r.total }))
    .sort(
      (a, b) => b.total - a.total || cmp(a.user.nameAr, b.user.nameAr) || cmp(a.user.id, b.user.id),
    );

  return {
    kind,
    shiftId,
    branchId: shift.branchId,
    deviceId: shift.deviceId,
    deviceCode: input.deviceCode,
    businessDate: shift.businessDate,
    openedAt: shift.openedAt,
    openedBy: reportUser(users, shift.openedBy),
    closedAt: close ? close.closedAt : null,
    closedBy: close ? reportUser(users, close.closedBy) : null,
    closeApprovedBy:
      close && close.closeApprovedBy !== null ? reportUser(users, close.closeApprovedBy) : null,
    generatedAt: input.generatedAt,
    currency: 'SAR',
    sales,
    refunds,
    netSales,
    orders: { paid, cancelled, cancelledTotal, active, averageTicket },
    byOrderType,
    payments: paymentRows,
    cash: {
      openingFloat: shift.openingFloat,
      sales: cb.sales,
      refunds: cb.refunds,
      cashIn: cb.cashIn,
      cashOut: cb.cashOut,
      expected: cb.expected,
      counted,
      variance,
      tendered,
      changeGiven,
    },
    cashMovements: movementList,
    documents,
    byCashier,
  };
}

function zeroRow(): { count: number; total: number } {
  return { count: 0, total: 0 };
}

function assertDocAmounts(
  v: Pick<InvoiceDto, 'grossTotal' | 'discountTotal' | 'total' | 'vatTotal' | 'netTotal'>,
): void {
  assertHalalas(v.grossTotal, 'invoice.grossTotal');
  assertHalalas(v.discountTotal, 'invoice.discountTotal');
  assertHalalas(v.total, 'invoice.total');
  assertHalalas(v.vatTotal, 'invoice.vatTotal');
  assertHalalas(v.netTotal, 'invoice.netTotal');
}

/**
 * The close decision for the blind count, computed AFTER the cashier entered countedCash:
 * variance = countedCash − expected; needsApproval = variance ≠ 0 (manager PIN, user decision).
 * Sign: negative = cash short, positive = cash over. @throws RangeError on a non-integer input or
 * a negative count.
 */
export function closeVariance(
  expected: number,
  countedCash: Halalas,
): { variance: number; needsApproval: boolean } {
  assertHalalas(expected, 'expected');
  assertHalalas(countedCash, 'countedCash');
  if (countedCash < 0) throw new RangeError(`countedCash must not be negative, got ${countedCash}`);
  const variance = countedCash - expected;
  return { variance: variance === 0 ? 0 : variance, needsApproval: variance !== 0 };
}
