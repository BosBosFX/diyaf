import { describe, expect, it } from 'vitest';
import { rng, uid } from '../internal/fixtures';
import { CHART_OF_ACCOUNTS } from '../posting/chart-of-accounts';
import {
  buildJournalEntry,
  computeExpenseAmounts,
  type JournalEntryDraft,
  type PostingEventInput,
} from '../posting/rules';
import {
  paymentMethodsReportSchema,
  profitLossReportSchema,
  salesByCategoryReportSchema,
  salesByItemReportSchema,
  salesSummaryReportSchema,
  trialBalanceReportSchema,
  vatReturnReportSchema,
  type ReportHeader,
} from '../schemas/reports';
import {
  addDaysToBusinessDate,
  buildPaymentMethods,
  buildProfitLoss,
  buildSalesByCategory,
  buildSalesByItem,
  buildSalesSummary,
  buildTrialBalance,
  buildVatReturn,
  enumerateBusinessDates,
  type AccountMovement,
  type DailySalesAggregate,
  type ItemSalesAggregate,
  type LineSums,
  type ReportAccount,
} from './builders';

/* Worked examples for the report builders (ARCHITECTURE §13.3, decisions #97, #103, #105). */

const header = (from = '2026-11-01', to = '2026-11-30'): ReportHeader => ({
  from,
  to,
  branchId: null,
  branch: null,
  generatedAt: '2026-11-19T12:00:00.000Z',
  currency: 'SAR',
});

// ───────────────────────────── dates ─────────────────────────────

describe('enumerateBusinessDates / addDaysToBusinessDate', () => {
  it('lists every date inclusive, across month, year and leap-day boundaries', () => {
    expect(enumerateBusinessDates('2026-11-29', '2026-12-02')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(enumerateBusinessDates('2027-12-31', '2028-01-01')).toEqual([
      '2027-12-31',
      '2028-01-01',
    ]);
    expect(enumerateBusinessDates('2028-02-28', '2028-03-01')).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
    expect(enumerateBusinessDates('2026-11-19', '2026-11-19')).toEqual(['2026-11-19']);
    expect(enumerateBusinessDates('2026-01-01', '2026-12-31')).toHaveLength(365);
  });

  it('from > to → []; an invalid date → RangeError', () => {
    expect(enumerateBusinessDates('2026-11-20', '2026-11-19')).toEqual([]);
    expect(() => enumerateBusinessDates('2026-02-30', '2026-03-01')).toThrow(RangeError);
    expect(() => enumerateBusinessDates('2026-11-01', '20261130')).toThrow(RangeError);
  });

  it('adds and subtracts days (UTC arithmetic)', () => {
    expect(addDaysToBusinessDate('2026-11-19', -6)).toBe('2026-11-13');
    expect(addDaysToBusinessDate('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDaysToBusinessDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysToBusinessDate('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDaysToBusinessDate('2026-12-31', 365)).toBe('2027-12-31');
    expect(addDaysToBusinessDate('2026-11-19', 0)).toBe('2026-11-19');
    expect(() => addDaysToBusinessDate('2026-11-31', 1)).toThrow(RangeError);
    expect(() => addDaysToBusinessDate('2026-11-19', 0.5)).toThrow(RangeError);
  });
});

// ───────────────────────────── sales-summary ─────────────────────────────

const day = (businessDate: string, o: Partial<DailySalesAggregate> = {}): DailySalesAggregate => ({
  businessDate,
  invoiceCount: 0,
  grossTotal: 0,
  discountTotal: 0,
  total: 0,
  vatTotal: 0,
  netTotal: 0,
  creditNoteCount: 0,
  refundTotal: 0,
  refundVat: 0,
  refundNet: 0,
  ...o,
});

describe('buildSalesSummary', () => {
  const range = { from: '2026-11-17', to: '2026-11-19' };
  // 17th: two invoices (worked example 37.80 + 11.50); 19th: one invoice and the refund of the
  // worked example (credit note on its own date, decision #103).
  const rows = [
    day('2026-11-19', {
      invoiceCount: 1,
      grossTotal: 1150,
      total: 1150,
      vatTotal: 150,
      netTotal: 1000,
      creditNoteCount: 1,
      refundTotal: 3780,
      refundVat: 493,
      refundNet: 3287,
    }),
    day('2026-11-17', {
      invoiceCount: 2,
      grossTotal: 5350,
      discountTotal: 420,
      total: 4930,
      vatTotal: 643,
      netTotal: 4287,
    }),
  ];

  it('zero-fills every date and nets refunds on their own date', () => {
    const r = buildSalesSummary(range, rows);
    expect(r.days.map((d) => d.businessDate)).toEqual(['2026-11-17', '2026-11-18', '2026-11-19']);
    expect(r.days[0]).toEqual({
      businessDate: '2026-11-17',
      invoiceCount: 2,
      gross: 5350,
      discounts: 420,
      sales: 4930,
      refundCount: 0,
      refunds: 0,
      netSales: 4930,
      vat: 643,
      netExVat: 4287,
      averageTicket: 2465,
    });
    expect(r.days[1]).toMatchObject({ invoiceCount: 0, sales: 0, netSales: 0, averageTicket: 0 });
    expect(r.days[2]).toMatchObject({
      sales: 1150,
      refunds: 3780,
      netSales: -2630,
      vat: -343,
      netExVat: -2287,
      averageTicket: 1150, // refunds are not netted into the average ticket (#105)
    });
    expect(r.totals).toEqual({
      invoiceCount: 3,
      gross: 6500,
      discounts: 420,
      sales: 6080,
      refundCount: 1,
      refunds: 3780,
      netSales: 2300,
      vat: 300,
      netExVat: 2000,
      averageTicket: 2027, // 6080 / 3 = 2026.67 → 2027 (recomputed, not averaged)
    });
    expect(r.totals.netSales).toBe(r.totals.netExVat + r.totals.vat);
    expect(() =>
      salesSummaryReportSchema.parse({ header: header(range.from, range.to), ...r }),
    ).not.toThrow();
  });

  it('averageTicket rounds half up', () => {
    const r = buildSalesSummary({ from: '2026-11-19', to: '2026-11-19' }, [
      day('2026-11-19', {
        invoiceCount: 2,
        grossTotal: 1001,
        total: 1001,
        vatTotal: 131,
        netTotal: 870,
      }),
    ]);
    expect(r.totals.averageTicket).toBe(501); // 500.5 → 501
  });

  it('no rows → all zero days', () => {
    const r = buildSalesSummary(range, []);
    expect(r.days).toHaveLength(3);
    expect(Object.values(r.totals).every((v) => v === 0)).toBe(true);
  });

  it('rejects rows outside the range, duplicates and bad aggregates', () => {
    expect(() => buildSalesSummary(range, [day('2026-11-20')])).toThrow(RangeError);
    expect(() => buildSalesSummary(range, [day('2026-11-16')])).toThrow(RangeError);
    expect(() => buildSalesSummary(range, [day('2026-11-18'), day('2026-11-18')])).toThrow(
      RangeError,
    );
    expect(() => buildSalesSummary(range, [day('2026-11-18', { total: -1 })])).toThrow(RangeError);
    expect(() => buildSalesSummary(range, [day('2026-11-18', { vatTotal: 1.5 })])).toThrow(
      RangeError,
    );
    expect(() => buildSalesSummary({ from: '2026-11-31', to: '2026-12-01' }, [])).toThrow(
      RangeError,
    );
  });
});

// ───────────────────────────── sales-by-item / category ─────────────────────────────

const ZERO: LineSums = { qty: 0, gross: 0, discounts: 0, total: 0, vat: 0, net: 0 };
/** VAT-inclusive line sums with the per-line split done by hand. */
const sums = (qty: number, gross: number, discounts: number, vat: number): LineSums => ({
  qty,
  gross,
  discounts,
  total: gross - discounts,
  vat,
  net: gross - discounts - vat,
});

const CAT_GRILL = uid(600);
const CAT_DRINKS = uid(601);
const item = (
  n: number,
  cat: string,
  sold: LineSums,
  refunded: LineSums = ZERO,
): ItemSalesAggregate => ({
  itemId: uid(500 + n),
  nameAr: `صنف ${n}`,
  nameEn: `Item ${n}`,
  categoryId: cat,
  categoryNameAr: cat === CAT_GRILL ? 'مشويات' : 'مشروبات',
  categoryNameEn: cat === CAT_GRILL ? 'Grills' : 'Drinks',
  sold,
  refunded,
});

describe('buildSalesByItem / buildSalesByCategory', () => {
  const rows = [
    // shawarma: 2 sold (worked example), both refunded
    item(1, CAT_GRILL, sums(2, 4200, 420, 493), sums(2, 4200, 420, 493)),
    // kebab: 3 sold at 25.00, no refund
    item(2, CAT_GRILL, sums(3, 7500, 0, 978)),
    // tea: 5 sold at 3.00
    item(3, CAT_DRINKS, sums(5, 1500, 0, 196)),
    // juice: 1 sold at 12.00
    item(4, CAT_DRINKS, sums(1, 1200, 0, 157)),
    // no line in range on either side → absent
    item(5, CAT_DRINKS, ZERO),
  ];

  it('nets refunds, sorts by total DESC, qty DESC, itemId and computes shares', () => {
    const r = buildSalesByItem(rows);
    expect(r.items.map((i) => i.itemId)).toEqual([uid(502), uid(503), uid(504), uid(501)]);
    expect(r.items[0]).toMatchObject({
      soldQty: 3,
      refundedQty: 0,
      qty: 3,
      total: 7500,
      net: 6522,
      shareBp: 7353,
    });
    expect(r.items[3]).toEqual({
      itemId: uid(501),
      nameAr: 'صنف 1',
      nameEn: 'Item 1',
      categoryId: CAT_GRILL,
      categoryNameAr: 'مشويات',
      categoryNameEn: 'Grills',
      soldQty: 2,
      refundedQty: 2,
      qty: 0,
      gross: 0,
      discounts: 0,
      total: 0,
      vat: 0,
      net: 0,
      shareBp: 0,
    });
    expect(r.totals).toEqual({
      qty: 9,
      gross: 10_200,
      discounts: 0,
      total: 10_200,
      vat: 1331,
      net: 8869,
    });
    // shares: 7500/10200 = 73.53 %, 1500/10200 = 14.71 %, 1200/10200 = 11.76 %
    expect(r.items.map((i) => i.shareBp)).toEqual([7353, 1471, 1176, 0]);
    expect(() => salesByItemReportSchema.parse({ header: header(), ...r })).not.toThrow();
  });

  it('ties: equal totals sort by qty DESC then itemId ASC', () => {
    const r = buildSalesByItem([
      item(9, CAT_DRINKS, sums(1, 600, 0, 78)),
      item(8, CAT_DRINKS, sums(2, 600, 0, 78)),
      item(7, CAT_DRINKS, sums(1, 600, 0, 78)),
    ]);
    expect(r.items.map((i) => i.itemId)).toEqual([uid(508), uid(507), uid(509)]);
  });

  it('a refund-only item comes out negative; shares are clamped to 100 %', () => {
    const r = buildSalesByItem([
      item(1, CAT_GRILL, ZERO, sums(2, 4200, 420, 493)), // refund of a sale from last month
      item(2, CAT_GRILL, sums(1, 5000, 0, 652)),
    ]);
    expect(r.totals.total).toBe(5000 - 3780);
    expect(r.items.map((i) => [i.total, i.qty, i.shareBp])).toEqual([
      [5000, 1, 10_000], // 5000/1220 would be 409.8 %, capped
      [-3780, -2, 0],
    ]);
    expect(() => salesByItemReportSchema.parse({ header: header(), ...r })).not.toThrow();
  });

  it('duplicate itemIds are summed; bad aggregates throw', () => {
    const r = buildSalesByItem([
      item(3, CAT_DRINKS, sums(2, 600, 0, 78)),
      item(3, CAT_DRINKS, sums(3, 900, 0, 117)),
    ]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ qty: 5, total: 1500, vat: 195 });
    expect(() => buildSalesByItem([item(1, CAT_GRILL, { ...ZERO, qty: -1 })])).toThrow(RangeError);
    expect(() =>
      buildSalesByItem([item(1, CAT_GRILL, { ...ZERO, gross: Number.MAX_SAFE_INTEGER + 2 })]),
    ).toThrow(RangeError);
  });

  it('categories group the same aggregates; Σ totals agree with by-item', () => {
    const r = buildSalesByCategory(rows);
    expect(r.categories).toEqual([
      {
        categoryId: CAT_GRILL,
        nameAr: 'مشويات',
        nameEn: 'Grills',
        itemCount: 2,
        soldQty: 5,
        refundedQty: 2,
        qty: 3,
        gross: 7500,
        discounts: 0,
        total: 7500,
        vat: 978,
        net: 6522,
        shareBp: 7353,
      },
      {
        categoryId: CAT_DRINKS,
        nameAr: 'مشروبات',
        nameEn: 'Drinks',
        itemCount: 2, // the empty item 5 does not count
        soldQty: 6,
        refundedQty: 0,
        qty: 6,
        gross: 2700,
        discounts: 0,
        total: 2700,
        vat: 353,
        net: 2347,
        shareBp: 2647,
      },
    ]);
    expect(r.totals).toEqual(buildSalesByItem(rows).totals);
    expect(() => salesByCategoryReportSchema.parse({ header: header(), ...r })).not.toThrow();
  });

  it('empty input → empty report', () => {
    expect(buildSalesByItem([])).toEqual({
      items: [],
      totals: { qty: 0, gross: 0, discounts: 0, total: 0, vat: 0, net: 0 },
    });
    expect(buildSalesByCategory([]).categories).toEqual([]);
  });
});

// ───────────────────────────── payment-methods ─────────────────────────────

describe('buildPaymentMethods', () => {
  it('one row per method in PAYMENT_METHODS order, zero rows included', () => {
    const r = buildPaymentMethods([
      { method: 'card', kind: 'payment', count: 2, amount: 6000 },
      { method: 'cash', kind: 'refund', count: 1, amount: 1780 },
      { method: 'cash', kind: 'payment', count: 3, amount: 4930 },
      { method: 'card', kind: 'refund', count: 1, amount: 2000 },
    ]);
    expect(r).toEqual({
      methods: [
        { method: 'cash', count: 3, amount: 4930, refundCount: 1, refunds: 1780, net: 3150 },
        { method: 'card', count: 2, amount: 6000, refundCount: 1, refunds: 2000, net: 4000 },
      ],
      totals: { count: 5, amount: 10_930, refundCount: 2, refunds: 3780, net: 7150 },
    });
    expect(() => paymentMethodsReportSchema.parse({ header: header(), ...r })).not.toThrow();
  });

  it('no rows → both methods zero; refunds alone → negative net', () => {
    expect(buildPaymentMethods([]).methods).toEqual([
      { method: 'cash', count: 0, amount: 0, refundCount: 0, refunds: 0, net: 0 },
      { method: 'card', count: 0, amount: 0, refundCount: 0, refunds: 0, net: 0 },
    ]);
    expect(
      buildPaymentMethods([{ method: 'cash', kind: 'refund', count: 1, amount: 500 }]).totals.net,
    ).toBe(-500);
  });

  it('rejects unknown methods/kinds and bad aggregates', () => {
    expect(() =>
      buildPaymentMethods([{ method: 'cheque' as 'cash', kind: 'payment', count: 1, amount: 1 }]),
    ).toThrow(RangeError);
    expect(() =>
      buildPaymentMethods([{ method: 'cash', kind: 'void' as 'refund', count: 1, amount: 1 }]),
    ).toThrow(RangeError);
    expect(() =>
      buildPaymentMethods([{ method: 'cash', kind: 'payment', count: -1, amount: 1 }]),
    ).toThrow(RangeError);
  });
});

// ───────────────────────────── vat-return ─────────────────────────────

describe('buildVatReturn', () => {
  it('output VAT from sales less credit notes, input VAT from expenses, net payable', () => {
    const r = buildVatReturn({
      sales: { count: 3, net: 5287, vat: 793 },
      creditNotes: { count: 1, net: 3287, vat: 493 },
      purchases: { count: 2, net: 300_870, vat: 45_130 },
      nonVatPurchases: { count: 1, total: 1_200_000 },
    });
    expect(r).toEqual({
      sales: { count: 3, amount: 5287, vat: 793 },
      creditNotes: { count: 1, amount: 3287, vat: 493 },
      outputVat: { amount: 2000, vat: 300 },
      purchases: { count: 2, amount: 300_870, vat: 45_130 },
      nonVatPurchases: { count: 1, amount: 1_200_000 },
      netVatDue: 300 - 45_130, // refundable
    });
    expect(() => vatReturnReportSchema.parse({ header: header(), ...r })).not.toThrow();
  });

  it('payable when output exceeds input; all-zero period', () => {
    const z = { count: 0, net: 0, vat: 0 };
    expect(
      buildVatReturn({
        sales: { count: 1, net: 1000, vat: 150 },
        creditNotes: z,
        purchases: z,
        nonVatPurchases: { count: 0, total: 0 },
      }).netVatDue,
    ).toBe(150);
    const empty = buildVatReturn({
      sales: z,
      creditNotes: z,
      purchases: z,
      nonVatPurchases: { count: 0, total: 0 },
    });
    expect(empty.netVatDue).toBe(0);
    expect(() =>
      buildVatReturn({
        sales: { ...z, vat: -1 },
        creditNotes: z,
        purchases: z,
        nonVatPurchases: { count: 0, total: 0 },
      }),
    ).toThrow(RangeError);
  });
});

// ───────────────────────────── journal-based: shared fixture ─────────────────────────────

/** The seeded chart as the server would return it: ids by position, parents resolved. */
const COA_IDS = new Map<string, string>(CHART_OF_ACCOUNTS.map((a, i) => [a.key, uid(9000 + i)]));
const accId = (key: string) => COA_IDS.get(key) as string;
const ACCOUNTS: ReportAccount[] = CHART_OF_ACCOUNTS.map((a) => ({
  id: accId(a.key),
  code: a.code,
  nameAr: a.nameAr,
  nameEn: a.nameEn,
  type: a.type,
  parentId: a.parentKey === null ? null : accId(a.parentKey),
  systemKey: a.key,
  isPostable: a.isPostable,
}));

/** What the server's SQL produces: per-account sums, opening = entries before `from`. */
function movementsOf(
  drafts: readonly (JournalEntryDraft | null)[],
  from: string,
  to: string,
): AccountMovement[] {
  const m = new Map<string, AccountMovement>();
  for (const d of drafts) {
    if (!d || d.entryDate > to) continue;
    const before = d.entryDate < from;
    for (const l of d.lines) {
      const id = 'id' in l.account ? l.account.id : accId(l.account.key);
      const row = m.get(id) ?? {
        accountId: id,
        openingDebit: 0,
        openingCredit: 0,
        debit: 0,
        credit: 0,
      };
      if (before) {
        row.openingDebit += l.debit;
        row.openingCredit += l.credit;
      } else {
        row.debit += l.debit;
        row.credit += l.credit;
      }
      m.set(id, row);
    }
  }
  return [...m.values()];
}

const BRANCH = uid(2);
/** A month of activity through the real posting rules. */
function monthOfPostings(): (JournalEntryDraft | null)[] {
  const ev: PostingEventInput[] = [
    { sourceType: 'shift_open', shift: shiftRow('2026-10-31', 50_000, null, null) },
    // a sale last month, refunded this month (worked example: card 2000 + cash 1780)
    { sourceType: 'sale', invoice: workedSale('2026-10-31', uid(1)) },
    { sourceType: 'refund', creditNote: workedCredit('2026-11-02', uid(2)) },
    { sourceType: 'sale', invoice: workedSale('2026-11-05', uid(3)) },
    { sourceType: 'sale', invoice: workedSale('2026-11-06', uid(4)) },
    expense('2026-11-03', uid(11), 'exp_rent', 800_000, true, 'bank'),
    expense('2026-11-04', uid(12), 'exp_food_purchases', 345_000, true, 'cash'),
    expense('2026-11-04', uid(13), 'exp_salaries', 1_200_000, false, 'bank'),
    { sourceType: 'shift_variance', shift: shiftRow('2026-11-06', 50_000, 1, -250) },
    { sourceType: 'shift_variance', shift: shiftRow('2026-11-07', 50_000, 1, 100) },
    {
      sourceType: 'cash_out',
      cashMovement: {
        id: uid(21),
        branchId: BRANCH,
        businessDate: '2026-11-06',
        type: 'out',
        amount: 9000,
        reason: 'إيداع',
      },
    },
  ];
  return ev.map((e) => buildJournalEntry(e));
}
function shiftRow(date: string, float: number, counted: number | null, variance: number | null) {
  return {
    id: uid(30 + Number(date.slice(-2))),
    branchId: BRANCH,
    businessDate: date,
    deviceCode: 'P01',
    openingFloat: float,
    countedCash: counted,
    variance,
  };
}
function workedSale(date: string, id: string) {
  return {
    id,
    branchId: BRANCH,
    businessDate: date,
    invoiceNumber: `P01-${id.slice(-6)}`,
    grossTotal: 4200,
    discountTotal: 420,
    total: 3780,
    vatTotal: 493,
    netTotal: 3287,
    lines: [{ gross: 4200, total: 3780, net: 3287, vat: 493, vatRateBp: 1500 }],
    payments: [
      { kind: 'payment' as const, method: 'card' as const, amount: 2000 },
      { kind: 'payment' as const, method: 'cash' as const, amount: 1780 },
    ],
  };
}
function workedCredit(date: string, id: string) {
  const s = workedSale(date, id);
  return { ...s, payments: s.payments.map((p) => ({ ...p, kind: 'refund' as const })) };
}
function expense(
  date: string,
  id: string,
  key: string,
  total: number,
  vatIncluded: boolean,
  paidFrom: 'cash' | 'bank',
): PostingEventInput {
  return {
    sourceType: 'expense',
    expense: {
      id,
      branchId: BRANCH,
      expenseDate: date,
      accountId: accId(key),
      description: key,
      paidFrom,
      ...computeExpenseAmounts(total, vatIncluded),
    },
  };
}

// ───────────────────────────── trial-balance ─────────────────────────────

describe('buildTrialBalance', () => {
  const drafts = monthOfPostings();
  const tb = buildTrialBalance(ACCOUNTS, movementsOf(drafts, '2026-11-01', '2026-11-30'));

  it('balances, sorts by code, and splits opening (before from) from the period', () => {
    expect(tb.balanced).toBe(true);
    expect(tb.totals.debit).toBe(tb.totals.credit);
    expect(tb.totals.closingDebit).toBe(tb.totals.closingCredit);
    const codes = tb.rows.map((r) => r.code);
    expect(codes).toEqual([...codes].sort());
    const row = (key: string) => tb.rows.find((r) => r.accountId === accId(key));
    // October: float 50,000 + cash sale 1,780 in the drawer.
    expect(row('cash_on_hand')).toMatchObject({
      openingBalance: 51_780,
      // November: + 1780 × 2 sales + 100 over − 1780 refund − 250 short − 9000 out
      debit: 1780 * 2 + 100,
      credit: 1780 + 250 + 9000,
      closingBalance: 51_780 + 3560 + 100 - 1780 - 250 - 9000,
    });
    expect(row('vat_output')).toMatchObject({
      openingBalance: -493,
      debit: 493,
      credit: 986,
      closingBalance: -986,
    });
    expect(row('vat_output')).toMatchObject({ closingDebit: 0, closingCredit: 986 });
    expect(row('sales_returns')).toMatchObject({ openingBalance: 0, debit: 3287, credit: 0 });
    // header accounts and untouched accounts are absent
    expect(row('assets')).toBeUndefined();
    expect(row('exp_marketing')).toBeUndefined();
    expect(() => trialBalanceReportSchema.parse({ header: header(), ...tb })).not.toThrow();
  });

  it('an account whose only history nets to zero before `from` is omitted', () => {
    const a = accId('bank');
    const r = buildTrialBalance(ACCOUNTS, [
      { accountId: a, openingDebit: 500, openingCredit: 500, debit: 0, credit: 0 },
    ]);
    expect(r.rows).toEqual([]);
    expect(r.balanced).toBe(true);
  });

  it('flags an unbalanced ledger and rejects unknown accounts', () => {
    const r = buildTrialBalance(ACCOUNTS, [
      { accountId: accId('bank'), openingDebit: 0, openingCredit: 0, debit: 100, credit: 0 },
    ]);
    expect(r.balanced).toBe(false);
    expect(() => trialBalanceReportSchema.parse({ header: header(), ...r })).not.toThrow();
    expect(() =>
      buildTrialBalance(ACCOUNTS, [
        { accountId: uid(1), openingDebit: 0, openingCredit: 0, debit: 1, credit: 1 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      buildTrialBalance(ACCOUNTS, [
        { accountId: accId('bank'), openingDebit: -1, openingCredit: 0, debit: 0, credit: 0 },
      ]),
    ).toThrow(RangeError);
  });

  it('property: always balanced over 200 random ledgers of balanced entries (seeded)', () => {
    const r = rng(4_101_2026);
    const postable = ACCOUNTS.filter((a) => a.isPostable);
    for (let run = 0; run < 200; run++) {
      const entries: JournalEntryDraft[] = [];
      const count = 1 + r(40);
      for (let e = 0; e < count; e++) {
        // a balanced entry: n debit legs, credits split from their total
        const n = 1 + r(3);
        const debits = Array.from({ length: n }, () => 1 + r(r(2) === 0 ? 100 : 5_000_000));
        const total = debits.reduce((s, x) => s + x, 0);
        const cut = r(2) === 0 || total < 2 ? total : 1 + r(total - 1);
        const credits = cut === total ? [total] : [cut, total - cut];
        const pick = () => (postable[r(postable.length)] as ReportAccount).id;
        const date = addDaysToBusinessDate('2026-10-15', r(60));
        entries.push({
          sourceType: 'cash_in',
          sourceId: uid(e),
          branchId: BRANCH,
          entryDate: date,
          memo: null,
          reversesEntryId: null,
          total,
          lines: [
            ...debits.map((d, i) => ({
              lineNo: i + 1,
              account: { id: pick() },
              debit: d,
              credit: 0,
              memo: null,
            })),
            ...credits.map((c, i) => ({
              lineNo: n + i + 1,
              account: { id: pick() },
              debit: 0,
              credit: c,
              memo: null,
            })),
          ],
        });
      }
      const from = addDaysToBusinessDate('2026-10-15', r(60));
      const to = addDaysToBusinessDate(from, r(30));
      const tbr = buildTrialBalance(ACCOUNTS, movementsOf(entries, from, to));
      expect(tbr.balanced).toBe(true);
      // Σ closing balances = 0 and each row's closing = opening + debit − credit
      expect(tbr.rows.reduce((s, x) => s + x.closingBalance, 0)).toBe(0);
      for (const x of tbr.rows) {
        expect(x.closingBalance).toBe(x.openingBalance + x.debit - x.credit);
        expect(x.closingDebit - x.closingCredit).toBe(x.closingBalance);
      }
      const inRange = entries.filter((e) => e.entryDate >= from && e.entryDate <= to);
      expect(tbr.totals.debit).toBe(inRange.reduce((s, e) => s + e.total, 0));
    }
  });
});

// ───────────────────────────── profit-loss ─────────────────────────────

describe('buildProfitLoss', () => {
  const drafts = monthOfPostings();
  const pl = buildProfitLoss(ACCOUNTS, movementsOf(drafts, '2026-11-01', '2026-11-30'));
  const amt = (rows: { systemKey: string | null; amount: number }[]) =>
    Object.fromEntries(rows.map((r) => [r.systemKey, r.amount]));

  it('classifies revenue (contras negative), cost of sales, operating and other expenses', () => {
    // Two worked sales in November (+ the refund of October's sale on 2 Nov):
    // revenue 3652 × 2, discounts 365 × 2, returns 3287.
    expect(amt(pl.revenue)).toEqual({
      sales_revenue: 7304,
      sales_discounts: -730,
      sales_returns: -3287,
    });
    expect(pl.netRevenue).toBe(7304 - 730 - 3287);
    expect(pl.netRevenue).toBe(3287); // = net sales excl. VAT of the period (2 sales − 1 refund)
    // food 3,450.00 incl. VAT → 3,000.00 net
    expect(amt(pl.costOfSales)).toEqual({ exp_food_purchases: 300_000 });
    // rent 8,000.00 incl. VAT → 6,956.52; salaries 12,000.00 no VAT
    expect(amt(pl.operatingExpenses)).toEqual({ exp_salaries: 1_200_000, exp_rent: 695_652 });
    // short 2.50, over 1.00 → net 1.50 expense
    expect(amt(pl.otherExpenses)).toEqual({ cash_over_short: 150 });
    expect(pl.grossProfit).toBe(3287 - 300_000);
    expect(pl.netProfit).toBe(3287 - 300_000 - 1_895_652 - 150);
    expect(pl.revenue.map((r) => r.code)).toEqual(['4101', '4102', '4103']);
    expect(pl.operatingExpenses.map((r) => r.code)).toEqual(['5201', '5202']);
    expect(() => profitLossReportSchema.parse({ header: header(), ...pl })).not.toThrow();
  });

  it('netRevenue equals the revenue accounts’ journal movement; balance-sheet rows are ignored', () => {
    const rows = [...pl.revenue, ...pl.costOfSales, ...pl.operatingExpenses, ...pl.otherExpenses];
    const types = new Set(rows.map((r) => ACCOUNTS.find((a) => a.id === r.accountId)?.type));
    expect([...types].sort()).toEqual(['expense', 'revenue']);
  });

  it('cash over (a gain) shows as a negative expense', () => {
    const r = buildProfitLoss(ACCOUNTS, [
      {
        accountId: accId('cash_over_short'),
        openingDebit: 999,
        openingCredit: 0,
        debit: 0,
        credit: 400,
      },
    ]);
    expect(r.otherExpenses).toEqual([
      expect.objectContaining({ systemKey: 'cash_over_short', amount: -400 }),
    ]);
    expect(r.netProfit).toBe(400); // opening ignored
  });

  it('tenant-added accounts: a sub-header under operating expenses still counts as operating', () => {
    const sub: ReportAccount = {
      id: uid(9500),
      code: '5250',
      nameAr: 'مصاريف مكتب',
      nameEn: 'Office',
      type: 'expense',
      parentId: accId('operating_expenses'),
      systemKey: null,
      isPostable: false,
    };
    const leaf: ReportAccount = {
      id: uid(9501),
      code: '5251',
      nameAr: 'قرطاسية',
      nameEn: 'Stationery',
      type: 'expense',
      parentId: sub.id,
      systemKey: null,
      isPostable: true,
    };
    const orphan: ReportAccount = {
      id: uid(9502),
      code: '5950',
      nameAr: 'أخرى',
      nameEn: 'Misc',
      type: 'expense',
      parentId: accId('expenses'),
      systemKey: null,
      isPostable: true,
    };
    const r = buildProfitLoss(
      [...ACCOUNTS, sub, leaf, orphan],
      [
        { accountId: leaf.id, openingDebit: 0, openingCredit: 0, debit: 1000, credit: 0 },
        { accountId: orphan.id, openingDebit: 0, openingCredit: 0, debit: 50, credit: 0 },
        { accountId: accId('bank'), openingDebit: 0, openingCredit: 0, debit: 0, credit: 1050 },
      ],
    );
    expect(r.operatingExpenses.map((x) => x.accountId)).toEqual([leaf.id]);
    expect(r.otherExpenses.map((x) => x.accountId)).toEqual([orphan.id]);
    expect(r.netProfit).toBe(-1050);
  });

  it('empty period → all zero; unknown account → RangeError', () => {
    const r = buildProfitLoss(ACCOUNTS, []);
    expect(r).toMatchObject({ netRevenue: 0, grossProfit: 0, netProfit: 0, revenue: [] });
    expect(() =>
      buildProfitLoss(ACCOUNTS, [
        { accountId: uid(1), openingDebit: 0, openingCredit: 0, debit: 1, credit: 0 },
      ]),
    ).toThrow(RangeError);
  });
});

// ───────────────────────────── cross-report invariants ─────────────────────────────

describe('documents vs journal (decision #103 invariants)', () => {
  it('vat-return output VAT = vat_output movement; purchases VAT = vat_input movement', () => {
    const drafts = monthOfPostings();
    const mv = movementsOf(drafts, '2026-11-01', '2026-11-30');
    const of = (key: string) => mv.find((m) => m.accountId === accId(key)) as AccountMovement;
    // November documents: 2 sales, 1 credit note, 2 expenses with VAT, 1 without.
    const vr = buildVatReturn({
      sales: { count: 2, net: 3287 * 2, vat: 493 * 2 },
      creditNotes: { count: 1, net: 3287, vat: 493 },
      purchases: {
        count: 2,
        net:
          computeExpenseAmounts(800_000, true).netAmount +
          computeExpenseAmounts(345_000, true).netAmount,
        vat:
          computeExpenseAmounts(800_000, true).vatAmount +
          computeExpenseAmounts(345_000, true).vatAmount,
      },
      nonVatPurchases: { count: 1, total: 1_200_000 },
    });
    expect(vr.outputVat.vat).toBe(of('vat_output').credit - of('vat_output').debit);
    expect(vr.purchases.vat).toBe(of('vat_input').debit - of('vat_input').credit);
    expect(vr.outputVat.amount).toBe(buildProfitLoss(ACCOUNTS, mv).netRevenue);
  });

  it('sales-summary netSales = payment-methods net = by-item total for the same documents', () => {
    const summary = buildSalesSummary({ from: '2026-11-05', to: '2026-11-06' }, [
      day('2026-11-05', {
        invoiceCount: 1,
        grossTotal: 4200,
        discountTotal: 420,
        total: 3780,
        vatTotal: 493,
        netTotal: 3287,
      }),
      day('2026-11-06', {
        invoiceCount: 1,
        grossTotal: 4200,
        discountTotal: 420,
        total: 3780,
        vatTotal: 493,
        netTotal: 3287,
        creditNoteCount: 1,
        refundTotal: 3780,
        refundVat: 493,
        refundNet: 3287,
      }),
    ]);
    const pm = buildPaymentMethods([
      { method: 'card', kind: 'payment', count: 2, amount: 4000 },
      { method: 'cash', kind: 'payment', count: 2, amount: 3560 },
      { method: 'card', kind: 'refund', count: 1, amount: 2000 },
      { method: 'cash', kind: 'refund', count: 1, amount: 1780 },
    ]);
    const byItem = buildSalesByItem([
      item(1, CAT_GRILL, sums(4, 8400, 840, 986), sums(2, 4200, 420, 493)),
    ]);
    expect(summary.totals.netSales).toBe(3780);
    expect(pm.totals.net).toBe(summary.totals.netSales);
    expect(byItem.totals.total).toBe(summary.totals.netSales);
    expect(byItem.totals.vat).toBe(summary.totals.vat);
    expect(byItem.totals.net).toBe(summary.totals.netExVat);
  });
});
