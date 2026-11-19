import { describe, expect, it } from 'vitest';
import { IDS, orderBase, uid } from '../internal/fixtures';
import {
  shiftDtoSchema,
  type CashMovementDto,
  type InvoiceDto,
  type OrderDto,
  type PaymentDto,
} from '../schemas/sales';
import { SHIFT_REPORT_MAX_MOVEMENTS, shiftReportSchema } from '../schemas/shift-report';
import {
  closeVariance,
  computeShiftReport,
  expectedCash,
  type ReportUserLookup,
  type ShiftReportInput,
} from './shift';

/*
 * Worked shift (all amounts in halalas, VAT-inclusive, 15 %):
 *   opening float 500.00
 *   O1 takeaway  37.80 (gross 42.00 − 4.20)  cash: tendered 50.00, change 12.20       inv #11
 *   O2 dine-in   23.00                        card 23.00                              inv #12
 *   O3 delivery  57.50                        split: card 30.00 + cash 30.00 → 27.50  inv #13
 *                                             applied, change 2.50
 *   O4 takeaway  11.50  cash exact, then refunded in this shift (cash 11.50)          inv #14, CN #15
 *   O5 dine-in   46.00  card, then refunded in this shift (card 46.00)                inv #16, CN #17
 *   O6 takeaway   0.00  100 % discount on 20.00, no payment rows                      inv #18
 *   O7 cancelled 17.25  (after a kitchen send, manager approved)
 *   O8 open       9.99  (still active: X only)
 *   O0 = a sale of the EARLIER shift (inv #5 there), refunded now in cash 28.75        CN #19
 *   cash in 100.00 (float top-up), cash out 50.00 (supplier, manager approved)
 *   expected = 500.00 + (37.80 + 27.50 + 11.50) − (11.50 + 28.75) + 100.00 − 50.00 = 586.55
 */

const S = IDS.shift;
const S_EARLIER = uid(40);
const S_OTHER = uid(41);
const CASHIER = IDS.user;
const MANAGER = IDS.manager;
const OWNER = uid(8);
const STRANGER = uid(9);
const T = (hhmmss: string) => `2026-11-19T${hhmmss}.000Z`;

const users: ReportUserLookup = new Map([
  [CASHIER, { nameAr: 'سارة', nameEn: 'Sara' }],
  [MANAGER, { nameAr: 'خالد', nameEn: 'Khalid' }],
  [OWNER, { nameAr: 'المالك', nameEn: 'Owner' }],
]);

const shift: ShiftReportInput['shift'] = {
  id: S,
  branchId: IDS.branch,
  deviceId: IDS.device,
  businessDate: '2026-11-19',
  openedAt: T('08:00:00'),
  openedBy: CASHIER,
  openingFloat: 50_000,
};

type Totals = { gross: number; discount?: number; net: number; vat: number };

function order(
  n: number,
  type: OrderDto['type'],
  status: OrderDto['status'],
  t: Totals,
  over: Partial<OrderDto> = {},
): OrderDto {
  const discount = t.discount ?? 0;
  const settled = status === 'paid' || status === 'refunded';
  return {
    ...orderBase({
      id: uid(100 + n),
      ticketNo: n === 0 ? 1 : n,
      type,
      status,
      tableId: type === 'dine_in' ? IDS.table : null,
      guests: type === 'dine_in' ? 2 : null,
      customerName: type === 'delivery' ? 'عميل' : null,
      customerPhone: type === 'delivery' ? '0551234567' : null,
      discountType: discount > 0 ? 'amount' : null,
      discountValue: discount > 0 ? discount : null,
      discountReason: discount > 0 ? 'promo' : null,
      discountApprovedBy: discount > 0 ? MANAGER : null,
      paidAt: settled ? T('12:00:00') : null,
    }),
    grossTotal: t.gross,
    discountTotal: discount,
    total: t.gross - discount,
    netTotal: t.net,
    vatTotal: t.vat,
    ...over,
  };
}

function invoice(counter: number, o: OrderDto, over: Partial<InvoiceDto> = {}): InvoiceDto {
  return {
    id: uid(600 + counter),
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: S,
    orderId: o.id,
    type: 'simplified',
    originalInvoiceId: null,
    creditReason: null,
    approvedBy: null,
    counter,
    invoiceNumber: `P01-${String(counter).padStart(6, '0')}`,
    issuedAt: '2026-11-19T12:00:00Z',
    businessDate: '2026-11-19',
    sellerName: 'مطعم ضياف',
    sellerVatNumber: '300000000000003',
    grossTotal: o.grossTotal,
    discountTotal: o.discountTotal,
    total: o.total,
    vatTotal: o.vatTotal,
    netTotal: o.netTotal,
    previousHash: 'AAAA',
    hash: 'BBBB',
    hashScheme: 'json-v1',
    qrBase64: 'CCCC',
    receivedBy: CASHIER,
    ...over,
  };
}

function creditNote(counter: number, original: InvoiceDto, over: Partial<InvoiceDto> = {}) {
  return invoice(counter, { id: original.orderId } as OrderDto, {
    type: 'credit_note',
    originalInvoiceId: original.id,
    creditReason: 'customer complaint',
    approvedBy: MANAGER,
    grossTotal: original.grossTotal,
    discountTotal: original.discountTotal,
    total: original.total,
    vatTotal: original.vatTotal,
    netTotal: original.netTotal,
    receivedBy: MANAGER,
    ...over,
  });
}

let payN = 0;
function pay(
  inv: InvoiceDto,
  method: PaymentDto['method'],
  amount: number,
  over: Partial<PaymentDto> = {},
): PaymentDto {
  const kind = inv.type === 'credit_note' ? 'refund' : 'payment';
  const cashPayment = kind === 'payment' && method === 'cash';
  return {
    id: uid(800 + payN++),
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: inv.shiftId,
    orderId: inv.orderId,
    invoiceId: inv.id,
    kind,
    method,
    amount,
    tendered: cashPayment ? amount : null,
    changeGiven: cashPayment ? 0 : null,
    reference: null,
    receivedBy: inv.receivedBy,
    businessDate: '2026-11-19',
    createdAt: T('12:00:01'),
    ...over,
  };
}

function movement(
  n: number,
  type: 'in' | 'out',
  amount: number,
  createdAt: string,
  over: Partial<CashMovementDto> = {},
): CashMovementDto {
  return {
    id: uid(900 + n),
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: S,
    userId: CASHIER,
    type,
    amount,
    reason: type === 'in' ? 'float top-up' : 'supplier',
    approvedBy: type === 'out' ? MANAGER : null,
    businessDate: '2026-11-19',
    createdAt,
    ...over,
  };
}

// ── the worked shift ──
const O1 = order(1, 'takeaway', 'paid', { gross: 4200, discount: 420, net: 3287, vat: 493 });
const O2 = order(2, 'dine_in', 'paid', { gross: 2300, net: 2000, vat: 300 });
const O3 = order(3, 'delivery', 'paid', { gross: 5750, net: 5000, vat: 750 });
const O4 = order(4, 'takeaway', 'refunded', { gross: 1150, net: 1000, vat: 150 });
const O5 = order(5, 'dine_in', 'refunded', { gross: 4600, net: 4000, vat: 600 });
const O6 = order(6, 'takeaway', 'paid', { gross: 2000, discount: 2000, net: 0, vat: 0 });
const O7 = order(
  7,
  'takeaway',
  'cancelled',
  { gross: 1725, net: 1500, vat: 225 },
  {
    sentAt: T('09:00:00'),
    cancelledAt: T('09:10:00'),
    cancelReason: 'customer left',
    cancelApprovedBy: MANAGER,
  },
);
const O8 = order(8, 'takeaway', 'open', { gross: 999, net: 869, vat: 130 });
const O0 = order(
  0,
  'dine_in',
  'refunded',
  { gross: 2875, net: 2500, vat: 375 },
  {
    shiftId: S_EARLIER,
    businessDate: '2026-11-18',
  },
);

const I11 = invoice(11, O1);
const I12 = invoice(12, O2, { receivedBy: MANAGER });
const I13 = invoice(13, O3);
const I14 = invoice(14, O4);
const C15 = creditNote(15, I14);
const I16 = invoice(16, O5, { receivedBy: MANAGER });
const C17 = creditNote(17, I16);
const I18 = invoice(18, O6);
const I5 = invoice(5, O0, { shiftId: S_EARLIER, businessDate: '2026-11-18' });
const C19 = creditNote(19, I5);

const payments: PaymentDto[] = [
  pay(I11, 'cash', 3780, { tendered: 5000, changeGiven: 1220 }),
  pay(I12, 'card', 2300, { reference: '4242' }),
  pay(I13, 'card', 3000),
  pay(I13, 'cash', 2750, { tendered: 3000, changeGiven: 250 }),
  pay(I14, 'cash', 1150),
  pay(C15, 'cash', 1150),
  pay(I16, 'card', 4600),
  pay(C17, 'card', 4600),
  pay(C19, 'cash', 2875),
  // the earlier shift's own payment: filtered out
  pay(I5, 'cash', 2875, { tendered: 3000, changeGiven: 125 }),
];

const movements: CashMovementDto[] = [
  movement(2, 'out', 5000, T('14:00:00')),
  movement(1, 'in', 10_000, '2026-11-19T10:00:00Z'),
  movement(3, 'in', 77_700, T('10:00:00'), { shiftId: S_OTHER }),
];

function workedInput(over: Partial<ShiftReportInput> = {}): ShiftReportInput {
  return {
    kind: 'x',
    shift,
    deviceCode: 'P01',
    orders: [O1, O2, O3, O4, O5, O6, O7, O8, O0],
    // shuffled on purpose: documents are ordered by counter
    invoices: [C19, I13, I11, C17, I5, I18, I12, C15, I16, I14],
    payments,
    cashMovements: movements,
    users,
    generatedAt: T('16:00:00'),
    ...over,
  };
}

function emptyInput(over: Partial<ShiftReportInput> = {}): ShiftReportInput {
  return workedInput({ orders: [], invoices: [], payments: [], cashMovements: [], ...over });
}

describe('expectedCash', () => {
  it('worked shift: 500.00 + 76.80 − 40.25 + 100.00 − 50.00 = 586.55', () => {
    expect(
      expectedCash({ shiftId: S, openingFloat: 50_000, payments, cashMovements: movements }),
    ).toBe(58_655);
  });

  it('change never counts: 100.00 tendered on 37.80 adds 37.80', () => {
    const p = pay(I11, 'cash', 3780, { tendered: 10_000, changeGiven: 6220 });
    expect(expectedCash({ shiftId: S, openingFloat: 0, payments: [p], cashMovements: [] })).toBe(
      3780,
    );
  });

  it('card payments and card refunds never count', () => {
    const rows = [pay(I12, 'card', 2300), pay(C17, 'card', 4600)];
    expect(
      expectedCash({ shiftId: S, openingFloat: 1000, payments: rows, cashMovements: [] }),
    ).toBe(1000);
  });

  it('filters by shiftId (rows of other shifts are ignored)', () => {
    const p = pay(I5, 'cash', 2875, { tendered: 2875 });
    const m = movement(9, 'in', 500, T('10:00:00'), { shiftId: S_OTHER });
    expect(expectedCash({ shiftId: S, openingFloat: 0, payments: [p], cashMovements: [m] })).toBe(
      0,
    );
  });

  it('is signed: a cash refund of an earlier sale on an empty drawer goes negative', () => {
    expect(
      expectedCash({
        shiftId: S,
        openingFloat: 0,
        payments: [pay(C19, 'cash', 2875)],
        cashMovements: [],
      }),
    ).toBe(-2875);
  });

  it('cash-out cap boundary: out = expected leaves 0; the repo rejects amount > expected', () => {
    const base = { shiftId: S, openingFloat: 10_000, payments: [pay(I14, 'cash', 1150)] };
    const cap = expectedCash({ ...base, cashMovements: [] });
    expect(cap).toBe(11_150);
    // amount = cap is allowed (amount > cap is false) and empties the drawer exactly
    const out = movement(5, 'out', cap, T('15:00:00'));
    expect(cap > cap).toBe(false);
    expect(expectedCash({ ...base, cashMovements: [out] })).toBe(0);
    // one halala more would leave the drawer negative: CASH_OUT_EXCEEDS_DRAWER
    expect(cap + 1 > cap).toBe(true);
    expect(expectedCash({ ...base, cashMovements: [{ ...out, amount: cap + 1 }] })).toBe(-1);
    // a later cash-out is capped by what is left
    expect(expectedCash({ ...base, cashMovements: [{ ...out, amount: 5000 }] })).toBe(6150);
  });

  it('throws on non-integer amounts', () => {
    expect(() =>
      expectedCash({ shiftId: S, openingFloat: 10.5, payments: [], cashMovements: [] }),
    ).toThrow(RangeError);
  });
});

describe('closeVariance', () => {
  it('short (negative), over (positive), exact (0, no approval)', () => {
    expect(closeVariance(58_655, 58_600)).toEqual({ variance: -55, needsApproval: true });
    expect(closeVariance(58_655, 58_700)).toEqual({ variance: 45, needsApproval: true });
    expect(closeVariance(58_655, 58_655)).toEqual({ variance: 0, needsApproval: false });
  });

  it('negative expected: counting 0 gives a positive variance', () => {
    expect(closeVariance(-2875, 0)).toEqual({ variance: 2875, needsApproval: true });
  });

  it('never returns -0', () => {
    expect(Object.is(closeVariance(0, 0).variance, 0)).toBe(true);
  });

  it('rejects a negative or fractional count', () => {
    expect(() => closeVariance(100, -1)).toThrow(RangeError);
    expect(() => closeVariance(100, 1.5)).toThrow(RangeError);
    expect(() => closeVariance(0.5, 1)).toThrow(RangeError);
  });
});

describe('computeShiftReport: worked X report', () => {
  const r = computeShiftReport(workedInput());

  it('parses with shiftReportSchema', () => {
    expect(shiftReportSchema.parse(r)).toEqual(r);
  });

  it('header', () => {
    expect(r).toMatchObject({
      kind: 'x',
      shiftId: S,
      branchId: IDS.branch,
      deviceId: IDS.device,
      deviceCode: 'P01',
      businessDate: '2026-11-19',
      openedAt: T('08:00:00'),
      openedBy: { id: CASHIER, nameAr: 'سارة', nameEn: 'Sara' },
      closedAt: null,
      closedBy: null,
      closeApprovedBy: null,
      generatedAt: T('16:00:00'),
      currency: 'SAR',
    });
  });

  it('sales = the 6 simplified invoices of the shift (refunded ones stay; 0.00 order counts)', () => {
    expect(r.sales).toEqual({
      count: 6,
      gross: 20_000,
      discounts: 2420,
      total: 17_580,
      vat: 2293,
      net: 15_287,
    });
  });

  it('refunds = credit notes issued in this shift, incl. one for an earlier shift sale', () => {
    expect(r.refunds).toEqual({ count: 3, total: 8625, vat: 1125, net: 7500 });
    expect(r.netSales).toEqual({ total: 8955, vat: 1168, net: 7787 });
  });

  it('orders: earlier-shift order excluded; cancelled counted apart; active counted', () => {
    expect(r.orders).toEqual({
      paid: 6,
      cancelled: 1,
      cancelledTotal: 1725,
      active: 1,
      averageTicket: 2930, // 175.80 / 6
    });
    expect(r.orders.paid).toBe(r.sales.count);
  });

  it('byOrderType in ORDER_TYPES order and sums to sales', () => {
    expect(r.byOrderType).toEqual([
      { type: 'dine_in', count: 2, total: 6900 },
      { type: 'takeaway', count: 3, total: 4930 },
      { type: 'delivery', count: 1, total: 5750 },
    ]);
    expect(r.byOrderType.reduce((s, x) => s + x.total, 0)).toBe(r.sales.total);
  });

  it('payments per method (split counted on both rows); Σ net = netSales.total', () => {
    expect(r.payments).toEqual([
      { method: 'cash', count: 3, amount: 7680, refundCount: 2, refunds: 4025, net: 3655 },
      { method: 'card', count: 3, amount: 9900, refundCount: 1, refunds: 4600, net: 5300 },
    ]);
    const paidIn = r.payments.reduce((s, p) => s + p.amount, 0);
    const paidOut = r.payments.reduce((s, p) => s + p.refunds, 0);
    expect(paidIn).toBe(r.sales.total); // the 0.00 order has no payment rows
    expect(paidOut).toBe(r.refunds.total);
    expect(r.payments.reduce((s, p) => s + p.net, 0)).toBe(r.netSales.total);
  });

  it('cash drawer: expected 586.55; tendered − change = cash sales', () => {
    expect(r.cash).toEqual({
      openingFloat: 50_000,
      sales: 7680,
      refunds: 4025,
      cashIn: 10_000,
      cashOut: 5000,
      expected: 58_655,
      counted: null,
      variance: null,
      tendered: 9150,
      changeGiven: 1470,
    });
    expect(r.cash.tendered - r.cash.changeGiven).toBe(r.cash.sales);
  });

  it('cash movements by createdAt instant (mixed precision), other shifts excluded', () => {
    expect(r.cashMovements).toEqual([
      {
        id: uid(901),
        type: 'in',
        amount: 10_000,
        reason: 'float top-up',
        createdAt: '2026-11-19T10:00:00Z',
        user: { id: CASHIER, nameAr: 'سارة', nameEn: 'Sara' },
        approvedBy: null,
      },
      {
        id: uid(902),
        type: 'out',
        amount: 5000,
        reason: 'supplier',
        createdAt: T('14:00:00'),
        user: { id: CASHIER, nameAr: 'سارة', nameEn: 'Sara' },
        approvedBy: { id: MANAGER, nameAr: 'خالد', nameEn: 'Khalid' },
      },
    ]);
  });

  it('documents: invoice number range by counter over both types', () => {
    expect(r.documents).toEqual({ first: 'P01-000011', last: 'P01-000019', count: 9 });
    expect(r.documents.count).toBe(r.sales.count + r.refunds.count);
  });

  it('byCashier: simplified invoices by receivedBy, total desc (credit notes excluded)', () => {
    expect(r.byCashier).toEqual([
      { user: { id: CASHIER, nameAr: 'سارة', nameEn: 'Sara' }, count: 4, total: 10_680 },
      { user: { id: MANAGER, nameAr: 'خالد', nameEn: 'Khalid' }, count: 2, total: 6900 },
    ]);
    expect(r.byCashier.reduce((s, c) => s + c.total, 0)).toBe(r.sales.total);
  });

  it('input order does not change the result', () => {
    const rev = computeShiftReport(
      workedInput({
        orders: [...workedInput().orders].reverse(),
        invoices: [...workedInput().invoices].reverse(),
        payments: [...payments].reverse(),
        cashMovements: [...movements].reverse(),
      }),
    );
    expect(rev).toEqual(r);
  });
});

describe('computeShiftReport: Z report', () => {
  const closeAt = T('23:30:00');
  const z = (counted: number, approver: string | null) =>
    computeShiftReport(
      workedInput({
        kind: 'z',
        orders: workedInput().orders.filter((o) => o.id !== O8.id), // close requires no active orders
        generatedAt: closeAt,
        close: {
          closedBy: CASHIER,
          closedAt: closeAt,
          countedCash: counted,
          closeApprovedBy: approver,
        },
      }),
    );

  it('balanced close: variance 0, no approver; parses; fits a closed ShiftDto', () => {
    const r = z(58_655, null);
    expect(shiftReportSchema.parse(r)).toEqual(r);
    expect(r).toMatchObject({
      kind: 'z',
      closedAt: closeAt,
      closedBy: { id: CASHIER, nameAr: 'سارة', nameEn: 'Sara' },
      closeApprovedBy: null,
      generatedAt: closeAt,
      cash: { expected: 58_655, counted: 58_655, variance: 0 },
      orders: { active: 0 },
    });
    const closed = shiftDtoSchema.parse({
      ...shift,
      status: 'closed',
      closedBy: CASHIER,
      closedAt: closeAt,
      expectedCash: r.cash.expected,
      countedCash: r.cash.counted,
      variance: r.cash.variance,
      closeApprovedBy: null,
      zSummary: r,
      version: 2,
    });
    expect(closed.zSummary?.cash.variance).toBe(0);
  });

  it('short 0.55: variance −55, manager on the report', () => {
    const r = z(58_600, MANAGER);
    expect(shiftReportSchema.parse(r).cash).toMatchObject({ counted: 58_600, variance: -55 });
    expect(r.closeApprovedBy).toEqual({ id: MANAGER, nameAr: 'خالد', nameEn: 'Khalid' });
  });

  it('over 1.00: variance +100', () => {
    expect(z(58_755, MANAGER).cash.variance).toBe(100);
  });

  it('empty Z of a shift with only a float, counted 0 → variance = −float', () => {
    const r = computeShiftReport(
      emptyInput({
        kind: 'z',
        generatedAt: closeAt,
        close: { closedBy: OWNER, closedAt: closeAt, countedCash: 0, closeApprovedBy: OWNER },
      }),
    );
    expect(shiftReportSchema.parse(r).cash).toMatchObject({ expected: 50_000, variance: -50_000 });
  });

  it('throws on kind/close mismatches and approval rule violations', () => {
    const close = {
      closedBy: CASHIER,
      closedAt: closeAt,
      countedCash: 58_655,
      closeApprovedBy: null,
    };
    expect(() => computeShiftReport(workedInput({ kind: 'z', generatedAt: closeAt }))).toThrow(
      RangeError,
    );
    expect(() =>
      computeShiftReport(workedInput({ kind: 'x', generatedAt: closeAt, close })),
    ).toThrow(RangeError);
    expect(() =>
      computeShiftReport(workedInput({ kind: 'z', generatedAt: T('23:30:01'), close })),
    ).toThrow(/closedAt/);
    // variance ≠ 0 without approver
    expect(() =>
      computeShiftReport(
        workedInput({ kind: 'z', generatedAt: closeAt, close: { ...close, countedCash: 58_600 } }),
      ),
    ).toThrow(/requires closeApprovedBy/);
    // variance = 0 with an approver
    expect(() =>
      computeShiftReport(
        workedInput({
          kind: 'z',
          generatedAt: closeAt,
          close: { ...close, closeApprovedBy: MANAGER },
        }),
      ),
    ).toThrow(/must be null/);
    // negative count
    expect(() =>
      computeShiftReport(
        workedInput({
          kind: 'z',
          generatedAt: closeAt,
          close: { ...close, countedCash: -1, closeApprovedBy: MANAGER },
        }),
      ),
    ).toThrow(RangeError);
  });
});

describe('computeShiftReport: edge cases', () => {
  it('empty shift: zeros, null document range, empty lists; parses', () => {
    const r = computeShiftReport(emptyInput({ shift: { ...shift, openingFloat: 0 } }));
    expect(shiftReportSchema.parse(r)).toEqual(r);
    expect(r.sales).toEqual({ count: 0, gross: 0, discounts: 0, total: 0, vat: 0, net: 0 });
    expect(r.refunds).toEqual({ count: 0, total: 0, vat: 0, net: 0 });
    expect(r.netSales).toEqual({ total: 0, vat: 0, net: 0 });
    expect(r.orders).toEqual({
      paid: 0,
      cancelled: 0,
      cancelledTotal: 0,
      active: 0,
      averageTicket: 0,
    });
    expect(r.byOrderType.map((x) => [x.type, x.count, x.total])).toEqual([
      ['dine_in', 0, 0],
      ['takeaway', 0, 0],
      ['delivery', 0, 0],
    ]);
    expect(r.payments.map((p) => [p.method, p.count, p.net])).toEqual([
      ['cash', 0, 0],
      ['card', 0, 0],
    ]);
    expect(r.cash.expected).toBe(0);
    expect(r.cashMovements).toEqual([]);
    expect(r.documents).toEqual({ first: null, last: null, count: 0 });
    expect(r.byCashier).toEqual([]);
  });

  it('a shift with only a refund of an earlier sale: negative net sales and drawer', () => {
    const r = computeShiftReport(
      emptyInput({
        shift: { ...shift, openingFloat: 0 },
        orders: [O0],
        invoices: [I5, C19],
        payments: [pay(C19, 'cash', 2875)],
      }),
    );
    expect(shiftReportSchema.parse(r)).toEqual(r);
    expect(r.sales.count).toBe(0);
    expect(r.orders.paid).toBe(0); // O0 belongs to the earlier shift
    expect(r.netSales).toEqual({ total: -2875, vat: -375, net: -2500 });
    expect(r.payments[0]).toEqual({
      method: 'cash',
      count: 0,
      amount: 0,
      refundCount: 1,
      refunds: 2875,
      net: -2875,
    });
    expect(r.cash.expected).toBe(-2875);
    expect(r.documents).toEqual({ first: 'P01-000019', last: 'P01-000019', count: 1 });
  });

  it('zero-total order only (100 % discount): one invoice, no payments, average 0', () => {
    const r = computeShiftReport(emptyInput({ orders: [O6], invoices: [I18] }));
    expect(shiftReportSchema.parse(r)).toEqual(r);
    expect(r.sales).toEqual({ count: 1, gross: 2000, discounts: 2000, total: 0, vat: 0, net: 0 });
    expect(r.orders.averageTicket).toBe(0);
    expect(r.payments.every((p) => p.count === 0)).toBe(true);
    expect(r.byCashier).toEqual([
      { user: { id: CASHIER, nameAr: 'سارة', nameEn: 'Sara' }, count: 1, total: 0 },
    ]);
  });

  it('cancelled orders are excluded from sales and payments', () => {
    const r = computeShiftReport(emptyInput({ orders: [O7] }));
    expect(r.sales.count).toBe(0);
    expect(r.orders).toMatchObject({ paid: 0, cancelled: 1, cancelledTotal: 1725 });
    expect(r.documents.count).toBe(0);
  });

  it('averageTicket rounds half up: (10.01 + 10.00) / 2 = 10.005 → 10.01', () => {
    const a = order(21, 'takeaway', 'paid', { gross: 1001, net: 870, vat: 131 });
    const b = order(22, 'takeaway', 'paid', { gross: 1000, net: 870, vat: 130 });
    const r = computeShiftReport(
      emptyInput({ orders: [a, b], invoices: [invoice(1, a), invoice(2, b)] }),
    );
    expect(r.orders.averageTicket).toBe(1001);
  });

  it('unknown users print as — and keep their id; long names are cut to 80', () => {
    const long = 'م'.repeat(120);
    const r = computeShiftReport(
      emptyInput({
        shift: { ...shift, openedBy: STRANGER },
        users: new Map([[CASHIER, { nameAr: long, nameEn: '  ' }]]),
        invoices: [I11],
        orders: [O1],
      }),
    );
    expect(shiftReportSchema.parse(r)).toEqual(r);
    expect(r.openedBy).toEqual({ id: STRANGER, nameAr: '—', nameEn: '—' });
    expect(r.byCashier[0]?.user).toEqual({ id: CASHIER, nameAr: 'م'.repeat(80), nameEn: '—' });
  });

  it('an invoice whose order is missing is counted under takeaway', () => {
    const r = computeShiftReport(emptyInput({ invoices: [I12] })); // O2 (dine-in) not passed
    expect(r.byOrderType[1]).toEqual({ type: 'takeaway', count: 1, total: 2300 });
  });

  it('byCashier ties: same total → by nameAr (code units), then id', () => {
    const a = order(31, 'takeaway', 'paid', { gross: 1150, net: 1000, vat: 150 });
    const b = order(32, 'takeaway', 'paid', { gross: 1150, net: 1000, vat: 150 });
    const r = computeShiftReport(
      emptyInput({
        orders: [a, b],
        invoices: [invoice(1, a, { receivedBy: CASHIER }), invoice(2, b, { receivedBy: MANAGER })],
      }),
    );
    // 'خالد' (U+062E) sorts before 'سارة' (U+0633)
    expect(r.byCashier.map((c) => c.user.nameEn)).toEqual(['Khalid', 'Sara']);
  });

  it(`lists at most ${SHIFT_REPORT_MAX_MOVEMENTS} movements but totals include all`, () => {
    const many = Array.from({ length: SHIFT_REPORT_MAX_MOVEMENTS + 5 }, (_, i) =>
      movement(i + 10, 'in', 100, new Date(Date.parse(T('09:00:00')) + i * 1000).toISOString()),
    );
    const r = computeShiftReport(emptyInput({ cashMovements: many }));
    expect(shiftReportSchema.parse(r)).toEqual(r);
    expect(r.cashMovements).toHaveLength(SHIFT_REPORT_MAX_MOVEMENTS);
    expect(r.cashMovements[0]?.id).toBe(uid(910));
    expect(r.cash.cashIn).toBe(100 * (SHIFT_REPORT_MAX_MOVEMENTS + 5));
  });

  it('movements at the same instant are ordered by id', () => {
    const at = T('11:00:00');
    const r = computeShiftReport(
      emptyInput({ cashMovements: [movement(7, 'in', 100, at), movement(6, 'in', 200, at)] }),
    );
    expect(r.cashMovements.map((m) => m.id)).toEqual([uid(906), uid(907)]);
  });
});
