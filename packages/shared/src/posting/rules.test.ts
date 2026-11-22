import { describe, expect, it } from 'vitest';
import {
  line,
  orderBase,
  rng,
  uid,
  workedLine,
  workedOrder,
  type LineSpec,
} from '../internal/fixtures';
import { planPayments, type TenderInput } from '../order/payments';
import { expectedCash } from '../order/shift';
import { recomputeOrder } from '../order/totals';
import { splitVatInclusive } from '../vat';
import {
  assertBalancedEntry,
  buildJournalEntry,
  computeExpenseAmounts,
  PostingError,
  type AccountRef,
  type ExpensePostingInput,
  type JournalEntryDraft,
  type OpeningBalancePostingInput,
  type PostingEventInput,
  type PostingPayment,
  type RefundPostingInput,
  type ReversalPostingInput,
  type SalePostingInput,
  type ShiftPostingInput,
} from './rules';

/*
 * Worked examples for the M4 posting rules (ARCHITECTURE §13.2, decisions #97, #99–#101).
 * Amounts are halalas. Every draft returned by buildJournalEntry is re-checked here with
 * assertBalancedEntry and an independent Σ debit = Σ credit.
 */

const BRANCH = uid(2);
const DATE = '2026-11-19';

// ───────────────────────────── helpers ─────────────────────────────

const refName = (a: AccountRef): string => ('key' in a ? a.key : `id:${a.id}`);

/** Signed balance per account (debit − credit). */
function ledger(...drafts: (JournalEntryDraft | null)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of drafts) {
    if (!d) continue;
    for (const l of d.lines) {
      const k = refName(l.account);
      out[k] = (out[k] ?? 0) + l.debit - l.credit;
    }
  }
  for (const k of Object.keys(out)) if (out[k] === 0) delete out[k];
  return out;
}

/** Compact line list: ['Dr cash_on_hand 1780', 'Cr vat_output 493', …]. */
function legs(d: JournalEntryDraft | null): string[] {
  if (!d) return [];
  return d.lines.map((l) =>
    l.debit > 0 ? `Dr ${refName(l.account)} ${l.debit}` : `Cr ${refName(l.account)} ${l.credit}`,
  );
}

function expectWellFormed(d: JournalEntryDraft): void {
  expect(() => assertBalancedEntry(d)).not.toThrow();
  const debit = d.lines.reduce((s, l) => s + l.debit, 0);
  const credit = d.lines.reduce((s, l) => s + l.credit, 0);
  expect(debit).toBe(credit);
  expect(d.total).toBe(debit);
  d.lines.forEach((l, i) => {
    expect(l.lineNo).toBe(i + 1);
    expect(Number.isSafeInteger(l.debit) && Number.isSafeInteger(l.credit)).toBe(true);
    expect(l.debit > 0 !== l.credit > 0).toBe(true);
    expect(l.debit >= 0 && l.credit >= 0).toBe(true);
  });
  const sides = d.lines.map((l) => `${l.debit > 0 ? 'D' : 'C'}${refName(l.account)}`);
  expect(new Set(sides).size).toBe(sides.length);
}

function post(event: PostingEventInput): JournalEntryDraft {
  const d = buildJournalEntry(event);
  expect(d).not.toBeNull();
  expectWellFormed(d as JournalEntryDraft);
  return d as JournalEntryDraft;
}

function expectPostingError(fn: () => unknown, code: PostingError['code']): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PostingError);
    expect((e as PostingError).code).toBe(code);
    return;
  }
  throw new Error('expected a PostingError');
}

/** A simplified invoice built by the real order math (recomputeOrder + planPayments). */
function saleOf(
  agg: ReturnType<typeof recomputeOrder>,
  tenders: TenderInput[],
  overrides: Partial<SalePostingInput> = {},
): SalePostingInput {
  const o = agg.order;
  const plan = planPayments(o.total, tenders);
  if (!plan.complete) throw new Error(`test tenders do not settle: ${plan.issues.join(',')}`);
  return {
    id: uid(7001),
    branchId: BRANCH,
    businessDate: DATE,
    invoiceNumber: 'P01-000001',
    grossTotal: o.grossTotal,
    discountTotal: o.discountTotal,
    total: o.total,
    vatTotal: o.vatTotal,
    netTotal: o.netTotal,
    lines: agg.lines.map((l) => ({
      gross: l.gross,
      total: l.total,
      net: l.net,
      vat: l.vat,
      vatRateBp: l.vatRateBp,
    })),
    payments: plan.payments.map((p) => ({ kind: 'payment', method: p.method, amount: p.amount })),
    ...overrides,
  };
}

function order(
  specs: LineSpec[],
  discount: { type: 'percent' | 'amount'; value: number } | null = null,
) {
  return recomputeOrder(
    orderBase({
      discountType: discount?.type ?? null,
      discountValue: discount?.value ?? null,
      discountReason: discount ? 'promo' : null,
    }),
    specs.map(line),
  );
}

/** The credit note of a sale: same totals, one refund per original payment. */
function creditNoteOf(sale: SalePostingInput, overrides: Partial<RefundPostingInput> = {}) {
  const cn: RefundPostingInput = {
    id: uid(7101),
    branchId: sale.branchId,
    businessDate: sale.businessDate,
    invoiceNumber: 'P01-000002',
    grossTotal: sale.grossTotal,
    discountTotal: sale.discountTotal,
    total: sale.total,
    vatTotal: sale.vatTotal,
    netTotal: sale.netTotal,
    payments: sale.payments.map((p) => ({ ...p, kind: 'refund' as const })),
    ...overrides,
  };
  return cn;
}

const WORKED_SALE = saleOf(recomputeOrder(workedOrder(), [workedLine()]), [
  { method: 'card', amount: 2000 },
  { method: 'cash', amount: 2000 },
]);

// ───────────────────────────── sale ─────────────────────────────

describe('sale: worked example (§9.1)', () => {
  // gross 4200, 10 % order discount 420, total 3780 = net 3287 + VAT 493.
  // grossExVat = 4200 − round(4200 × 15/115 = 547.83) = 4200 − 548 = 3652.
  // discountExVat = 3652 − 3287 = 365. Card 20.00 + cash 17.80 applied (20.00 tendered, 2.20 change).
  it('posts tenders, the ex-VAT discount, revenue and output VAT', () => {
    expect(WORKED_SALE.total).toBe(3780);
    expect(WORKED_SALE.vatTotal).toBe(493);
    const d = post({ sourceType: 'sale', invoice: WORKED_SALE });
    expect(d).toEqual({
      sourceType: 'sale',
      sourceId: uid(7001),
      branchId: BRANCH,
      entryDate: DATE,
      memo: 'P01-000001',
      reversesEntryId: null,
      total: 4145,
      lines: [
        { lineNo: 1, account: { key: 'cash_on_hand' }, debit: 1780, credit: 0, memo: null },
        { lineNo: 2, account: { key: 'card_clearing' }, debit: 2000, credit: 0, memo: null },
        { lineNo: 3, account: { key: 'sales_discounts' }, debit: 365, credit: 0, memo: null },
        { lineNo: 4, account: { key: 'sales_revenue' }, debit: 0, credit: 3652, memo: null },
        { lineNo: 5, account: { key: 'vat_output' }, debit: 0, credit: 493, memo: null },
      ],
    });
  });

  it('ties out: revenue − discount + VAT = what the tenders bring in; VAT = invoice VAT', () => {
    const l = ledger(buildJournalEntry({ sourceType: 'sale', invoice: WORKED_SALE }));
    expect(0 - (l.vat_output ?? 0)).toBe(WORKED_SALE.vatTotal);
    const revenueNet = 0 - (l.sales_revenue ?? 0) - (l.sales_discounts ?? 0);
    expect(revenueNet).toBe(WORKED_SALE.netTotal);
    expect((l.cash_on_hand ?? 0) + (l.card_clearing ?? 0)).toBe(revenueNet + WORKED_SALE.vatTotal);
  });
});

describe('sale: tenders', () => {
  const plain = order([{ lineNo: 1, unitPrice: 1150 }]); // 11.50: net 1000 + VAT 150

  it('cash only, no discount: three lines, no discount line', () => {
    const d = post({
      sourceType: 'sale',
      invoice: saleOf(plain, [{ method: 'cash', amount: 1150 }]),
    });
    expect(legs(d)).toEqual(['Dr cash_on_hand 1150', 'Cr sales_revenue 1000', 'Cr vat_output 150']);
  });

  it('card only', () => {
    const d = post({
      sourceType: 'sale',
      invoice: saleOf(plain, [{ method: 'card', amount: 1150 }]),
    });
    expect(legs(d)).toEqual([
      'Dr card_clearing 1150',
      'Cr sales_revenue 1000',
      'Cr vat_output 150',
    ]);
  });

  it('cash with change: only the applied amount posts (50.00 tendered, 38.50 change)', () => {
    const sale = saleOf(plain, [{ method: 'cash', amount: 5000 }]);
    expect(sale.payments).toEqual([{ kind: 'payment', method: 'cash', amount: 1150 }]);
    expect(legs(post({ sourceType: 'sale', invoice: sale }))[0]).toBe('Dr cash_on_hand 1150');
  });

  it('mixed split tenders (two cards + cash) merge into one line per method', () => {
    const agg = order([{ lineNo: 1, unitPrice: 2500, qty: 4 }]); // 100.00
    const sale = saleOf(agg, [
      { method: 'card', amount: 3000 },
      { method: 'card', amount: 4000 },
      { method: 'cash', amount: 5000 }, // applies 3000, change 2000
    ]);
    expect(sale.payments).toHaveLength(3);
    const d = post({ sourceType: 'sale', invoice: sale });
    // VAT = round(10000 × 15/115 = 1304.35) = 1304; net 8696.
    expect(legs(d)).toEqual([
      'Dr cash_on_hand 3000',
      'Dr card_clearing 7000',
      'Cr sales_revenue 8696',
      'Cr vat_output 1304',
    ]);
  });
});

describe('sale: discounts and rounding', () => {
  it('line amount discount: the ex-VAT discount goes to the contra account', () => {
    // gross 23.00 (VAT 3.00, ex 20.00) − 3.00 → total 20.00: VAT round(260.87) = 261, net 1739.
    // discountExVat = 2000 − 1739 = 261 (3.00 / 1.15 = 2.6087 → the VAT rounding lands here).
    const agg = order([{ lineNo: 1, unitPrice: 2300, discount: { type: 'amount', value: 300 } }]);
    expect(agg.order).toMatchObject({ total: 2000, vatTotal: 261, netTotal: 1739 });
    const d = post({
      sourceType: 'sale',
      invoice: saleOf(agg, [{ method: 'card', amount: 2000 }]),
    });
    expect(legs(d)).toEqual([
      'Dr card_clearing 2000',
      'Dr sales_discounts 261',
      'Cr sales_revenue 2000',
      'Cr vat_output 261',
    ]);
  });

  it('100 % discount: zero-total invoice, no payments, Dr discounts = Cr revenue, no VAT', () => {
    const agg = order(
      [
        { lineNo: 1, unitPrice: 1800, qty: 2, modifiers: [300] },
        { lineNo: 2, unitPrice: 650 },
      ],
      { type: 'percent', value: 10_000 },
    );
    expect(agg.order).toMatchObject({ grossTotal: 4850, total: 0, vatTotal: 0, netTotal: 0 });
    const sale = saleOf(agg, []);
    expect(sale.payments).toEqual([]);
    const d = post({ sourceType: 'sale', invoice: sale });
    // grossExVat = (4200 − 548) + (650 − 85) = 3652 + 565 = 4217.
    expect(legs(d)).toEqual(['Dr sales_discounts 4217', 'Cr sales_revenue 4217']);
    expect(d.total).toBe(4217);
  });

  it('a zero-gross invoice (free item, no discount) → null (nothing to post)', () => {
    const agg = order([{ lineNo: 1, unitPrice: 0 }]);
    expect(buildJournalEntry({ sourceType: 'sale', invoice: saleOf(agg, []) })).toBeNull();
  });

  it('multi-line rounding: VAT is the Σ of per-line rounded VAT, never re-derived', () => {
    // Three lines of 0.04: VAT per line round(0.52) = 1 → 3; the order-level figure would be
    // round(12 × 15/115 = 1.57) = 2. The entry posts the stored 3 and still balances.
    const agg = order([1, 2, 3].map((n) => ({ lineNo: n, unitPrice: 4 })));
    expect(agg.order).toMatchObject({ total: 12, vatTotal: 3, netTotal: 9 });
    const d = post({ sourceType: 'sale', invoice: saleOf(agg, [{ method: 'cash', amount: 12 }]) });
    expect(legs(d)).toEqual(['Dr cash_on_hand 12', 'Cr sales_revenue 9', 'Cr vat_output 3']);
  });

  it('a 1-halala discount can be absorbed by VAT rounding: no zero discount line', () => {
    // gross 4 (VAT 1, ex 3) − 1 → total 3 (VAT round(0.39) = 0, net 3): discountExVat = 0.
    const agg = order([{ lineNo: 1, unitPrice: 4, discount: { type: 'amount', value: 1 } }]);
    const d = post({ sourceType: 'sale', invoice: saleOf(agg, [{ method: 'cash', amount: 3 }]) });
    expect(legs(d)).toEqual(['Dr cash_on_hand 3', 'Cr sales_revenue 3']);
  });

  it('property: 400 random orders balance and tie out to the halala (seeded)', () => {
    const r = rng(20261119);
    const seen = { posted: 0, discounted: 0, zeroTotal: 0, mixed: 0 };
    for (let n = 0; n < 400; n++) {
      const lineCount = 1 + r(6);
      const specs: LineSpec[] = [];
      for (let i = 1; i <= lineCount; i++) {
        const unitPrice = r(5) === 0 ? r(10) : r(60_000);
        const qty = 1 + r(5);
        const modifiers = r(3) === 0 ? [r(500), r(300)] : [];
        const base = (unitPrice + modifiers.reduce((s, m) => s + m, 0)) * qty;
        let discount: LineSpec['discount'] = null;
        const pick = r(4);
        if (pick === 0) discount = { type: 'percent', value: 1 + r(10_000) };
        else if (pick === 1 && base > 0) discount = { type: 'amount', value: 1 + r(base) };
        specs.push({ lineNo: i, unitPrice, qty, modifiers, discount });
      }
      const od = r(3);
      const agg = (() => {
        try {
          return order(
            specs,
            od === 0 ? { type: 'percent', value: r(4) === 0 ? 10_000 : 1 + r(10_000) } : null,
          );
        } catch {
          return order(specs); // order discount on a zero base
        }
      })();
      const total = agg.order.total;
      const tenders: TenderInput[] = [];
      if (total > 0) {
        const card = r(3) === 0 ? 0 : r(total + 1);
        if (card > 0) tenders.push({ method: 'card', amount: card });
        if (total - card > 0)
          tenders.push({ method: 'cash', amount: total - card + r(3) * r(5000) });
      }
      const sale = saleOf(agg, tenders);
      const d = buildJournalEntry({ sourceType: 'sale', invoice: sale });
      const grossExVat = agg.lines.reduce(
        (s, l) => s + l.gross - splitVatInclusive(l.gross, l.vatRateBp).vat,
        0,
      );
      if (grossExVat === 0) {
        expect(d).toBeNull();
        continue;
      }
      expect(d).not.toBeNull();
      expectWellFormed(d as JournalEntryDraft);
      const l = ledger(d);
      expect(0 - (l.vat_output ?? 0)).toBe(sale.vatTotal);
      expect(0 - (l.sales_revenue ?? 0)).toBe(grossExVat);
      expect(l.sales_discounts ?? 0).toBe(grossExVat - sale.netTotal);
      expect((l.cash_on_hand ?? 0) + (l.card_clearing ?? 0)).toBe(sale.total);
      expect(0 - (l.sales_revenue ?? 0) - (l.sales_discounts ?? 0) + sale.vatTotal).toBe(
        sale.total,
      );
      // A sale and its full credit note cancel every balance except revenue vs contra accounts.
      const cn = buildJournalEntry({ sourceType: 'refund', creditNote: creditNoteOf(sale) });
      const both = ledger(d, cn);
      expect(Object.keys(both).sort()).toEqual(
        Object.keys(both)
          .filter((k) => k.startsWith('sales_'))
          .sort(),
      );
      expect(Object.values(both).reduce((s, v) => s + v, 0)).toBe(0);
      seen.posted++;
      if ((l.sales_discounts ?? 0) > 0) seen.discounted++;
      if (sale.total === 0) seen.zeroTotal++;
      if (l.cash_on_hand && l.card_clearing) seen.mixed++;
    }
    // The generator really covers the interesting cases.
    expect(seen.posted).toBeGreaterThan(380);
    expect(seen.discounted).toBeGreaterThan(100);
    expect(seen.zeroTotal).toBeGreaterThan(5);
    expect(seen.mixed).toBeGreaterThan(100);
  });
});

describe('sale: inconsistent input throws INCONSISTENT_INPUT', () => {
  const base = WORKED_SALE;
  const bad = (o: Partial<SalePostingInput>) => () =>
    buildJournalEntry({ sourceType: 'sale', invoice: { ...base, ...o } });

  it.each<[string, Partial<SalePostingInput>]>([
    [
      'a refund payment on a sale',
      { payments: [{ kind: 'refund', method: 'cash', amount: 3780 }] },
    ],
    ['Σ payments ≠ total', { payments: [{ kind: 'payment', method: 'cash', amount: 3779 }] }],
    ['no payments on a non-zero invoice', { payments: [] }],
    ['header total ≠ net + VAT', { vatTotal: 494 }],
    ['header gross − discount ≠ total', { discountTotal: 421 }],
    [
      'Σ lines ≠ header',
      { lines: [{ gross: 4200, total: 3780, net: 3288, vat: 492, vatRateBp: 1500 }] },
    ],
    [
      'a line with net + VAT ≠ total',
      { lines: [{ gross: 4200, total: 3780, net: 3287, vat: 494, vatRateBp: 1500 }] },
    ],
    [
      'a line total above its gross',
      { lines: [{ gross: 3000, total: 3780, net: 3287, vat: 493, vatRateBp: 1500 }] },
    ],
    ['a negative amount', { grossTotal: -4200 }],
    ['a fractional amount', { vatTotal: 493.5 }],
    ['an impossible date', { businessDate: '2026-02-30' }],
    [
      'an unknown tender method',
      { payments: [{ kind: 'payment', method: 'cheque' as 'cash', amount: 3780 }] },
    ],
  ])('%s', (_name, o) => expectPostingError(bad(o), 'INCONSISTENT_INPUT'));

  it('net above the ex-VAT gross (negative discount) is rejected', () => {
    // A line with no VAT stored at 15 %: grossExVat = 100 − 13 = 87 < net 100.
    const s: SalePostingInput = {
      ...base,
      grossTotal: 100,
      discountTotal: 0,
      total: 100,
      vatTotal: 0,
      netTotal: 100,
      lines: [{ gross: 100, total: 100, net: 100, vat: 0, vatRateBp: 1500 }],
      payments: [{ kind: 'payment', method: 'cash', amount: 100 }],
    };
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'sale', invoice: s }),
      'INCONSISTENT_INPUT',
    );
  });

  it('a 0 % VAT line posts its whole gross as revenue', () => {
    const s: SalePostingInput = {
      ...base,
      grossTotal: 100,
      discountTotal: 0,
      total: 100,
      vatTotal: 0,
      netTotal: 100,
      lines: [{ gross: 100, total: 100, net: 100, vat: 0, vatRateBp: 0 }],
      payments: [{ kind: 'payment', method: 'card', amount: 100 }],
    };
    expect(legs(post({ sourceType: 'sale', invoice: s }))).toEqual([
      'Dr card_clearing 100',
      'Cr sales_revenue 100',
    ]);
  });
});

// ───────────────────────────── refund ─────────────────────────────

describe('refund (credit note)', () => {
  it('mirrors the worked sale: returns at net, VAT back, tenders refunded per method', () => {
    const d = post({ sourceType: 'refund', creditNote: creditNoteOf(WORKED_SALE) });
    expect(d).toMatchObject({
      sourceType: 'refund',
      sourceId: uid(7101),
      memo: 'P01-000002',
      entryDate: DATE,
      reversesEntryId: null,
      total: 3780,
    });
    expect(legs(d)).toEqual([
      'Dr sales_returns 3287',
      'Dr vat_output 493',
      'Cr cash_on_hand 1780',
      'Cr card_clearing 2000',
    ]);
  });

  it('sale + refund: drawer, card clearing and VAT net to zero; revenue nets via the contras', () => {
    const l = ledger(
      buildJournalEntry({ sourceType: 'sale', invoice: WORKED_SALE }),
      buildJournalEntry({ sourceType: 'refund', creditNote: creditNoteOf(WORKED_SALE) }),
    );
    expect(l).toEqual({ sales_discounts: 365, sales_revenue: -3652, sales_returns: 3287 });
  });

  it('a credit note dated later posts on its own business date', () => {
    const d = post({
      sourceType: 'refund',
      creditNote: creditNoteOf(WORKED_SALE, { businessDate: '2026-11-20' }),
    });
    expect(d.entryDate).toBe('2026-11-20');
  });

  it('credit note of a zero-total invoice → null', () => {
    const cn = creditNoteOf(WORKED_SALE, {
      grossTotal: 4850,
      discountTotal: 4850,
      total: 0,
      vatTotal: 0,
      netTotal: 0,
      payments: [],
    });
    expect(buildJournalEntry({ sourceType: 'refund', creditNote: cn })).toBeNull();
  });

  it.each<[string, Partial<RefundPostingInput>]>([
    ['a payment-kind row', { payments: [{ kind: 'payment', method: 'cash', amount: 3780 }] }],
    ['Σ refunds ≠ total', { payments: [{ kind: 'refund', method: 'card', amount: 3000 }] }],
    ['total ≠ net + VAT', { netTotal: 3288 }],
  ])('rejects %s', (_n, o) =>
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'refund', creditNote: creditNoteOf(WORKED_SALE, o) }),
      'INCONSISTENT_INPUT',
    ),
  );
});

// ───────────────────────────── cash movements and shifts ─────────────────────────────

describe('cash_in / cash_out', () => {
  const mv = (type: 'in' | 'out', amount = 5000) => ({
    id: uid(7201),
    branchId: BRANCH,
    businessDate: DATE,
    type,
    amount,
    reason: 'فكة',
  });

  it('cash_in: drawer ← main cash box, memo = reason', () => {
    const d = post({ sourceType: 'cash_in', cashMovement: mv('in') });
    expect(legs(d)).toEqual(['Dr cash_on_hand 5000', 'Cr petty_cash 5000']);
    expect(d).toMatchObject({ sourceType: 'cash_in', sourceId: uid(7201), memo: 'فكة' });
  });

  it('cash_out: main cash box ← drawer', () => {
    const d = post({ sourceType: 'cash_out', cashMovement: mv('out', 2500) });
    expect(legs(d)).toEqual(['Dr petty_cash 2500', 'Cr cash_on_hand 2500']);
  });

  it('type must match the sourceType', () => {
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'cash_in', cashMovement: mv('out') }),
      'INCONSISTENT_INPUT',
    );
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'cash_out', cashMovement: mv('in') }),
      'INCONSISTENT_INPUT',
    );
  });

  it('amount 0 → null; negative → INCONSISTENT_INPUT', () => {
    expect(buildJournalEntry({ sourceType: 'cash_in', cashMovement: mv('in', 0) })).toBeNull();
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'cash_in', cashMovement: mv('in', -1) }),
      'INCONSISTENT_INPUT',
    );
  });
});

describe('shift_open / shift_close / shift_variance', () => {
  const shift = (o: Partial<ShiftPostingInput> = {}): ShiftPostingInput => ({
    id: uid(7301),
    branchId: BRANCH,
    businessDate: DATE,
    deviceCode: 'P01',
    openingFloat: 50_000,
    countedCash: null,
    variance: null,
    ...o,
  });

  it('shift_open: the float moves from the main cash box into the drawer', () => {
    const d = post({ sourceType: 'shift_open', shift: shift() });
    expect(legs(d)).toEqual(['Dr cash_on_hand 50000', 'Cr petty_cash 50000']);
    expect(d).toMatchObject({ memo: 'P01 2026-11-19', sourceId: uid(7301), entryDate: DATE });
  });

  it('shift_open with no float → null', () => {
    expect(
      buildJournalEntry({ sourceType: 'shift_open', shift: shift({ openingFloat: 0 }) }),
    ).toBeNull();
  });

  it('shift_close: counted cash goes back to the main cash box', () => {
    const d = post({
      sourceType: 'shift_close',
      shift: shift({ countedCash: 61_230, variance: 0 }),
    });
    expect(legs(d)).toEqual(['Dr petty_cash 61230', 'Cr cash_on_hand 61230']);
  });

  it('shift_close: counted 0 → null; still open (null) → INCONSISTENT_INPUT', () => {
    expect(
      buildJournalEntry({
        sourceType: 'shift_close',
        shift: shift({ countedCash: 0, variance: 0 }),
      }),
    ).toBeNull();
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'shift_close', shift: shift() }),
      'INCONSISTENT_INPUT',
    );
  });

  it('variance over (+3.50): Dr drawer, Cr cash over/short', () => {
    const d = post({
      sourceType: 'shift_variance',
      shift: shift({ countedCash: 1, variance: 350 }),
    });
    expect(legs(d)).toEqual(['Dr cash_on_hand 350', 'Cr cash_over_short 350']);
  });

  it('variance short (−12.25): Dr cash over/short, Cr drawer', () => {
    const d = post({
      sourceType: 'shift_variance',
      shift: shift({ countedCash: 1, variance: -1225 }),
    });
    expect(legs(d)).toEqual(['Dr cash_over_short 1225', 'Cr cash_on_hand 1225']);
  });

  it('variance 0 → null; null or fractional → INCONSISTENT_INPUT', () => {
    expect(
      buildJournalEntry({ sourceType: 'shift_variance', shift: shift({ variance: 0 }) }),
    ).toBeNull();
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'shift_variance', shift: shift() }),
      'INCONSISTENT_INPUT',
    );
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'shift_variance', shift: shift({ variance: 0.5 }) }),
      'INCONSISTENT_INPUT',
    );
  });

  it.each([
    ['short', -730],
    ['over', 415],
    ['exact', 0],
  ])('decision #99: the drawer account nets to zero over a closed shift (%s)', (_n, variance) => {
    const shiftId = uid(7301);
    const s1 = WORKED_SALE; // cash 1780 + card 2000
    const s2 = saleOf(order([{ lineNo: 1, unitPrice: 2875, qty: 2 }]), [
      { method: 'cash', amount: 10_000 },
    ]);
    const refunded = creditNoteOf(s2, { id: uid(7102) }); // cash refund of 5750 in the same shift
    const payments: PostingPayment[] = [...s1.payments, ...s2.payments, ...refunded.payments];
    const movements = [
      { id: uid(7211), type: 'in' as const, amount: 2000 },
      { id: uid(7212), type: 'out' as const, amount: 15_000 },
    ];
    const expected = expectedCash({
      shiftId,
      openingFloat: 50_000,
      payments: payments.map((p) => ({ ...p, shiftId })),
      cashMovements: movements.map((m) => ({ ...m, shiftId })),
    });
    expect(expected).toBe(50_000 + 1780 + 5750 - 5750 + 2000 - 15_000);
    const counted = expected + variance;
    const sh = shift({ countedCash: counted, variance });
    const drafts = [
      buildJournalEntry({ sourceType: 'shift_open', shift: sh }),
      buildJournalEntry({ sourceType: 'sale', invoice: s1 }),
      buildJournalEntry({ sourceType: 'sale', invoice: s2 }),
      buildJournalEntry({ sourceType: 'refund', creditNote: refunded }),
      ...movements.map((m) =>
        buildJournalEntry(
          m.type === 'in'
            ? {
                sourceType: 'cash_in',
                cashMovement: { ...m, branchId: BRANCH, businessDate: DATE, reason: 'x' },
              }
            : {
                sourceType: 'cash_out',
                cashMovement: { ...m, branchId: BRANCH, businessDate: DATE, reason: 'x' },
              },
        ),
      ),
      buildJournalEntry({ sourceType: 'shift_variance', shift: sh }),
      buildJournalEntry({ sourceType: 'shift_close', shift: sh }),
    ];
    const l = ledger(...drafts);
    expect(l.cash_on_hand).toBeUndefined(); // nets to exactly 0
    // The main cash box gained the counted cash less the float, net of in/out.
    expect(l.petty_cash ?? 0).toBe(counted - 50_000 - 2000 + 15_000);
    expect(l.cash_over_short ?? 0).toBe(0 - variance);
  });
});

// ───────────────────────────── expenses ─────────────────────────────

describe('computeExpenseAmounts', () => {
  it.each([
    // [total, vatIncluded, vat, net]
    [1150, true, 150, 1000],
    [345_000, true, 45_000, 300_000], // food purchases 3,450.00 (demo seed)
    [800_000, true, 104_348, 695_652], // rent 8,000.00: 1,043,478.26… → 104,348 (half-up)
    [100, true, 13, 87],
    [1, true, 0, 1],
    [1_200_000, false, 0, 1_200_000], // salaries: no VAT
    [0, true, 0, 0],
  ])('%i incl=%s → VAT %i, net %i', (total, incl, vat, net) => {
    expect(computeExpenseAmounts(total, incl)).toEqual({ total, vatAmount: vat, netAmount: net });
  });
});

describe('expense', () => {
  const FOOD = uid(8101);
  const exp = (o: Partial<ExpensePostingInput> = {}): ExpensePostingInput => ({
    id: uid(7401),
    branchId: BRANCH,
    expenseDate: '2026-11-18',
    accountId: FOOD,
    description: 'مشتريات خضار',
    paidFrom: 'cash',
    ...computeExpenseAmounts(345_000, true),
    ...o,
  });

  it('VAT included, paid in cash: Dr category net, Dr VAT input, Cr main cash box', () => {
    const d = post({ sourceType: 'expense', expense: exp() });
    expect(d).toMatchObject({
      sourceType: 'expense',
      sourceId: uid(7401),
      entryDate: '2026-11-18',
      memo: 'مشتريات خضار',
      total: 345_000,
    });
    expect(legs(d)).toEqual([`Dr id:${FOOD} 300000`, 'Dr vat_input 45000', 'Cr petty_cash 345000']);
  });

  it('no VAT, paid by bank: two lines, credits bank', () => {
    const d = post({
      sourceType: 'expense',
      expense: exp({ ...computeExpenseAmounts(1_200_000, false), paidFrom: 'bank' }),
    });
    expect(legs(d)).toEqual([`Dr id:${FOOD} 1200000`, 'Cr bank 1200000']);
  });

  it('total 0 → null', () => {
    expect(
      buildJournalEntry({ sourceType: 'expense', expense: exp(computeExpenseAmounts(0, true)) }),
    ).toBeNull();
  });

  it('rejects net + VAT ≠ total, an unknown paidFrom and an impossible date', () => {
    for (const o of [
      { vatAmount: 45_001 },
      { paidFrom: 'card' as 'cash' },
      { expenseDate: '2026-13-01' },
      { accountId: '' },
    ]) {
      expectPostingError(
        () => buildJournalEntry({ sourceType: 'expense', expense: exp(o) }),
        'INCONSISTENT_INPUT',
      );
    }
  });
});

// ───────────────────────────── reversal ─────────────────────────────

describe('reversal', () => {
  const ACCOUNT_IDS: Record<string, string> = {
    vat_input: uid(8001),
    petty_cash: uid(8002),
    bank: uid(8003),
  };
  /** The stored form of a draft (what the server loads): keys resolved to ids. */
  function stored(d: JournalEntryDraft, id = uid(7501)): ReversalPostingInput {
    return {
      id,
      sourceType: d.sourceType as ReversalPostingInput['sourceType'],
      sourceId: d.sourceId,
      branchId: d.branchId,
      entryDate: d.entryDate,
      memo: d.memo,
      lines: d.lines.map((l) => ({
        accountId: 'id' in l.account ? l.account.id : (ACCOUNT_IDS[l.account.key] as string),
        debit: l.debit,
        credit: l.credit,
        memo: l.memo,
      })),
    };
  }
  const expense = post({
    sourceType: 'expense',
    expense: {
      id: uid(7401),
      branchId: BRANCH,
      expenseDate: '2026-11-03',
      accountId: uid(8101),
      description: 'إيجار نوفمبر',
      paidFrom: 'cash',
      ...computeExpenseAmounts(1150, true),
    },
  });

  it('is the exact mirror: same order, sides swapped, original date/memo/source, reversesEntryId', () => {
    const original = stored(expense);
    const d = post({ sourceType: 'reversal', original });
    expect(d).toEqual({
      sourceType: 'reversal',
      sourceId: uid(7401),
      branchId: BRANCH,
      entryDate: '2026-11-03', // decision #101: the original's date, not the deletion date
      memo: 'إيجار نوفمبر',
      reversesEntryId: uid(7501),
      total: 1150,
      lines: [
        { lineNo: 1, account: { id: uid(8101) }, debit: 0, credit: 1000, memo: null },
        { lineNo: 2, account: { id: uid(8001) }, debit: 0, credit: 150, memo: null },
        { lineNo: 3, account: { id: uid(8002) }, debit: 1150, credit: 0, memo: null },
      ],
    });
    // original + reversal = 0 on every account
    const sum: Record<string, number> = {};
    for (const l of [...original.lines])
      sum[l.accountId] = (sum[l.accountId] ?? 0) + l.debit - l.credit;
    for (const l of d.lines) {
      const id = 'id' in l.account ? l.account.id : '';
      sum[id] = (sum[id] ?? 0) + l.debit - l.credit;
    }
    expect(Object.values(sum).every((v) => v === 0)).toBe(true);
  });

  it('keeps line memos', () => {
    const original = stored(expense);
    original.lines = original.lines.map((l, i) => ({ ...l, memo: `m${i}` }));
    expect(post({ sourceType: 'reversal', original }).lines.map((l) => l.memo)).toEqual([
      'm0',
      'm1',
      'm2',
    ]);
  });

  it('an original with no lines → null', () => {
    expect(
      buildJournalEntry({ sourceType: 'reversal', original: { ...stored(expense), lines: [] } }),
    ).toBeNull();
  });

  it('rejects a reversal of a reversal, an unbalanced original and a two-sided line', () => {
    const o = stored(expense);
    for (const original of [
      { ...o, sourceType: 'reversal' as unknown as 'expense' },
      { ...o, lines: o.lines.slice(1) },
      {
        ...o,
        lines: [
          { ...(o.lines[0] as ReversalPostingInput['lines'][number]), credit: 1 },
          ...o.lines.slice(1),
        ],
      },
    ]) {
      expectPostingError(
        () => buildJournalEntry({ sourceType: 'reversal', original }),
        'INCONSISTENT_INPUT',
      );
    }
  });
});

// ───────────────────────────── opening_balance ─────────────────────────────

describe('opening_balance (decision #112)', () => {
  const ob = (o: Partial<OpeningBalancePostingInput> = {}): OpeningBalancePostingInput => ({
    id: BRANCH, // the seed uses the branch id as source_id
    branchId: BRANCH,
    entryDate: '2026-11-01',
    memo: null,
    lines: [
      { account: { key: 'petty_cash' }, debit: 1_000_000, credit: 0 },
      { account: { key: 'bank' }, debit: 5_000_000, credit: 0 },
    ],
    ...o,
  });
  const postOb = (o: Partial<OpeningBalancePostingInput> = {}) =>
    post({ sourceType: 'opening_balance', openingBalance: ob(o) });
  const buildOb = (o: Partial<OpeningBalancePostingInput>) =>
    buildJournalEntry({ sourceType: 'opening_balance', openingBalance: ob(o) });

  it('demo seed: Dr main cash box 10,000.00, Dr bank 50,000.00, Cr opening equity 60,000.00', () => {
    expect(postOb()).toEqual({
      sourceType: 'opening_balance',
      sourceId: BRANCH,
      branchId: BRANCH,
      entryDate: '2026-11-01',
      memo: null,
      reversesEntryId: null,
      total: 6_000_000,
      lines: [
        { lineNo: 1, account: { key: 'petty_cash' }, debit: 1_000_000, credit: 0, memo: null },
        { lineNo: 2, account: { key: 'bank' }, debit: 5_000_000, credit: 0, memo: null },
        { lineNo: 3, account: { key: 'opening_equity' }, debit: 0, credit: 6_000_000, memo: null },
      ],
    });
  });

  it('cash only / bank only: one asset line + the equity credit', () => {
    expect(
      legs(postOb({ lines: [{ account: { key: 'petty_cash' }, debit: 25_050, credit: 0 }] })),
    ).toEqual(['Dr petty_cash 25050', 'Cr opening_equity 25050']);
    expect(legs(postOb({ lines: [{ account: { key: 'bank' }, debit: 1, credit: 0 }] }))).toEqual([
      'Dr bank 1',
      'Cr opening_equity 1',
    ]);
  });

  it('keeps the input id, date and memo', () => {
    const id = uid(7601);
    expect(postOb({ id, entryDate: '2026-10-01', memo: 'OB-2026' })).toMatchObject({
      sourceId: id,
      branchId: BRANCH,
      entryDate: '2026-10-01',
      memo: 'OB-2026',
    });
  });

  it('an overdrawn bank is a credit line; equity takes the net (credit)', () => {
    const d = postOb({
      lines: [
        { account: { key: 'petty_cash' }, debit: 300_000, credit: 0 },
        { account: { key: 'bank' }, debit: 0, credit: 120_000 },
      ],
    });
    expect(legs(d)).toEqual(['Dr petty_cash 300000', 'Cr bank 120000', 'Cr opening_equity 180000']);
    expect(d.total).toBe(300_000);
  });

  it('net credit (credits exceed debits): equity is debited, as the last line', () => {
    const d = postOb({
      lines: [
        { account: { key: 'petty_cash' }, debit: 50_000, credit: 0 },
        { account: { key: 'bank' }, debit: 0, credit: 200_000 },
      ],
    });
    expect(legs(d)).toEqual(['Dr petty_cash 50000', 'Cr bank 200000', 'Dr opening_equity 150000']);
    expect(ledger(d)).toEqual({ petty_cash: 50_000, bank: -200_000, opening_equity: 150_000 });
  });

  it('debits equal credits: no equity line', () => {
    expect(
      legs(
        postOb({
          lines: [
            { account: { key: 'petty_cash' }, debit: 70_000, credit: 0 },
            { account: { key: 'bank' }, debit: 0, credit: 70_000 },
          ],
        }),
      ),
    ).toEqual(['Dr petty_cash 70000', 'Cr bank 70000']);
  });

  it('drops zero lines', () => {
    expect(
      legs(
        postOb({
          lines: [
            { account: { key: 'bank' }, debit: 0, credit: 0 },
            { account: { key: 'petty_cash' }, debit: 1000, credit: 0 },
          ],
        }),
      ),
    ).toEqual(['Dr petty_cash 1000', 'Cr opening_equity 1000']);
  });

  it('the ledger equation holds: Σ assets = opening equity', () => {
    const r = rng(1122026);
    for (let i = 0; i < 200; i++) {
      // Each account at most once (#162): a random subset, in random order.
      const keys =
        r(2) === 0 ? (['petty_cash', 'bank'] as const) : (['bank', 'petty_cash'] as const);
      const lines = keys.slice(0, 1 + r(2)).map((k) => {
        const a = r(10_000_000);
        const side = r(10) < 7;
        return { account: { key: k }, debit: side ? a : 0, credit: side ? 0 : a };
      });
      const d = buildOb({ lines });
      const net = lines.reduce((s, l) => s + l.debit - l.credit, 0);
      if (lines.every((l) => l.debit === 0 && l.credit === 0)) {
        expect(d).toBeNull();
        continue;
      }
      expect(d).not.toBeNull();
      expectWellFormed(d as JournalEntryDraft);
      const led = ledger(d);
      expect(led.opening_equity ?? 0).toBe(-net);
      expect((led.petty_cash ?? 0) + (led.bank ?? 0)).toBe(net);
    }
  });

  it('no lines or all-zero lines → null (postEvent: empty)', () => {
    expect(buildOb({ lines: [] })).toBeNull();
    expect(
      buildOb({
        lines: [
          { account: { key: 'petty_cash' }, debit: 0, credit: 0 },
          { account: { key: 'bank' }, debit: 0, credit: 0 },
        ],
      }),
    ).toBeNull();
  });

  it.each<[string, Partial<OpeningBalancePostingInput>]>([
    ['both sides set', { lines: [{ account: { key: 'bank' }, debit: 100, credit: 50 }] }],
    ['a negative debit', { lines: [{ account: { key: 'bank' }, debit: -100, credit: 0 }] }],
    ['a negative credit', { lines: [{ account: { key: 'bank' }, debit: 0, credit: -100 }] }],
    ['a fractional amount', { lines: [{ account: { key: 'bank' }, debit: 10.5, credit: 0 }] }],
    [
      'an unsafe amount',
      { lines: [{ account: { key: 'bank' }, debit: Number.MAX_SAFE_INTEGER + 1, credit: 0 }] },
    ],
    [
      'a Σ beyond the safe range',
      {
        lines: [
          { account: { key: 'bank' }, debit: Number.MAX_SAFE_INTEGER, credit: 0 },
          { account: { key: 'petty_cash' }, debit: 1, credit: 0 },
        ],
      },
    ],
    [
      'opening_equity as an input key',
      { lines: [{ account: { key: 'opening_equity' as 'bank' }, debit: 100, credit: 0 }] },
    ],
    [
      'cash_on_hand (drawers are not opened here)',
      { lines: [{ account: { key: 'cash_on_hand' as 'bank' }, debit: 100, credit: 0 }] },
    ],
    [
      'a P&L account',
      { lines: [{ account: { key: 'sales_revenue' as 'bank' }, debit: 0, credit: 100 }] },
    ],
    [
      'the same key twice (never merged, #162)',
      {
        lines: [
          { account: { key: 'petty_cash' }, debit: 400, credit: 0 },
          { account: { key: 'petty_cash' }, debit: 600, credit: 0 },
        ],
      },
    ],
    [
      'the same key twice on opposite sides',
      {
        lines: [
          { account: { key: 'bank' }, debit: 400, credit: 0 },
          { account: { key: 'bank' }, debit: 0, credit: 100 },
        ],
      },
    ],
    [
      'the same key twice, one of them zero',
      {
        lines: [
          { account: { key: 'bank' }, debit: 400, credit: 0 },
          { account: { key: 'bank' }, debit: 0, credit: 0 },
        ],
      },
    ],
    [
      'the same id twice',
      {
        lines: [
          { account: { id: uid(8201) }, debit: 400, credit: 0 },
          { account: { id: uid(8202) }, debit: 0, credit: 50 },
          { account: { id: uid(8201) }, debit: 600, credit: 0 },
        ],
      },
    ],
    ['an empty id', { lines: [{ account: { id: '' }, debit: 100, credit: 0 }] }],
    ['a blank id', { lines: [{ account: { id: '   ' }, debit: 100, credit: 0 }] }],
    [
      'a non-string id',
      { lines: [{ account: { id: 42 } as unknown as { id: string }, debit: 100, credit: 0 }] },
    ],
    [
      'both key and id on one account',
      {
        lines: [
          {
            account: { key: 'bank', id: uid(8201) } as unknown as { id: string },
            debit: 100,
            credit: 0,
          },
        ],
      },
    ],
    [
      'neither key nor id',
      { lines: [{ account: {} as unknown as { id: string }, debit: 100, credit: 0 }] },
    ],
    [
      'no account',
      {
        lines: [{ account: null as unknown as { id: string }, debit: 100, credit: 0 }],
      },
    ],
    ['an empty entry id', { id: '' }],
    ['an empty branchId', { branchId: '' }],
    ['an impossible date', { entryDate: '2026-02-30' }],
    ['a non-ISO date', { entryDate: '01/11/2026' }],
  ])('rejects %s with INCONSISTENT_INPUT', (_n, o) =>
    expectPostingError(() => buildOb(o), 'INCONSISTENT_INPUT'),
  );

  it('validates keys and dates even when every amount is 0', () => {
    expectPostingError(
      () => buildOb({ lines: [{ account: { key: 'vat_input' as 'bank' }, debit: 0, credit: 0 }] }),
      'INCONSISTENT_INPUT',
    );
    expectPostingError(() => buildOb({ lines: [], entryDate: '' }), 'INCONSISTENT_INPUT');
  });

  it('seed + demo expenses: main cash box and bank stay positive', () => {
    const opening = postOb();
    const exp = (paidFrom: 'cash' | 'bank', total: number, n: number) =>
      post({
        sourceType: 'expense',
        expense: {
          id: uid(7700 + n),
          branchId: BRANCH,
          expenseDate: '2026-11-10',
          accountId: uid(8101),
          description: 'x',
          paidFrom,
          ...computeExpenseAmounts(total, true),
        },
      });
    const led = ledger(opening, exp('cash', 387_000, 1), exp('bank', 2_190_000, 2));
    expect(led.petty_cash).toBe(1_000_000 - 387_000);
    expect(led.bank).toBe(5_000_000 - 2_190_000);
    expect(led.opening_equity).toBe(-6_000_000);
  });
});

describe('opening_balance: { id } lines (M14, decision #162)', () => {
  const CASH_BOX = uid(8301); // petty_cash resolved by the server
  const BANK = uid(8302);
  const SUPPLIER = uid(8303); // a liability added by the owner (no systemKey)
  const LOAN = uid(8304);
  const CAPITAL = uid(8305); // an equity account other than opening_equity
  const ob = (lines: OpeningBalancePostingInput['lines']): OpeningBalancePostingInput => ({
    id: uid(7801), // the screen's document id (UUIDv7 per save, #161)
    branchId: BRANCH,
    entryDate: '2026-11-01',
    memo: 'Opening position',
    lines,
  });
  const postIds = (lines: OpeningBalancePostingInput['lines']) =>
    post({ sourceType: 'opening_balance', openingBalance: ob(lines) });

  it('posts id lines in input order with the equity line last (net debit → Cr equity)', () => {
    expect(
      postIds([
        { account: { id: CASH_BOX }, debit: 500_000, credit: 0 },
        { account: { id: BANK }, debit: 2_000_000, credit: 0 },
        { account: { id: SUPPLIER }, debit: 0, credit: 300_000 },
      ]),
    ).toEqual({
      sourceType: 'opening_balance',
      sourceId: uid(7801),
      branchId: BRANCH,
      entryDate: '2026-11-01',
      memo: 'Opening position',
      reversesEntryId: null,
      total: 2_500_000,
      lines: [
        { lineNo: 1, account: { id: CASH_BOX }, debit: 500_000, credit: 0, memo: null },
        { lineNo: 2, account: { id: BANK }, debit: 2_000_000, credit: 0, memo: null },
        { lineNo: 3, account: { id: SUPPLIER }, debit: 0, credit: 300_000, memo: null },
        { lineNo: 4, account: { key: 'opening_equity' }, debit: 0, credit: 2_200_000, memo: null },
      ],
    });
  });

  it('net credit (liabilities exceed assets, overdrawn bank): Dr opening_equity', () => {
    const d = postIds([
      { account: { id: CASH_BOX }, debit: 100_000, credit: 0 },
      { account: { id: BANK }, debit: 0, credit: 250_000 }, // overdrawn
      { account: { id: LOAN }, debit: 0, credit: 1_000_000 },
    ]);
    expect(legs(d)).toEqual([
      `Dr id:${CASH_BOX} 100000`,
      `Cr id:${BANK} 250000`,
      `Cr id:${LOAN} 1000000`,
      'Dr opening_equity 1150000',
    ]);
    expect(d.total).toBe(1_250_000);
  });

  it('an equity line (capital) by id is an ordinary credit; balanced input → no equity line', () => {
    expect(
      legs(
        postIds([
          { account: { id: BANK }, debit: 1_000_000, credit: 0 },
          { account: { id: CAPITAL }, debit: 0, credit: 1_000_000 },
        ]),
      ),
    ).toEqual([`Dr id:${BANK} 1000000`, `Cr id:${CAPITAL} 1000000`]);
  });

  it('{ key } and { id } lines may be mixed (refs are never merged)', () => {
    expect(
      legs(
        postIds([
          { account: { key: 'petty_cash' }, debit: 1_000, credit: 0 },
          { account: { id: BANK }, debit: 2_000, credit: 0 },
        ]),
      ),
    ).toEqual(['Dr petty_cash 1000', `Dr id:${BANK} 2000`, 'Cr opening_equity 3000']);
  });

  it('all-zero id lines → null ("clear")', () => {
    expect(
      buildJournalEntry({
        sourceType: 'opening_balance',
        openingBalance: ob([
          { account: { id: CASH_BOX }, debit: 0, credit: 0 },
          { account: { id: SUPPLIER }, debit: 0, credit: 0 },
        ]),
      }),
    ).toBeNull();
  });

  it('the reversal of an opening entry balances and nets every account to zero', () => {
    const ids: Record<string, string> = { opening_equity: uid(8399) };
    const r = rng(1622026);
    const pool = [CASH_BOX, BANK, SUPPLIER, LOAN, CAPITAL];
    for (let n = 0; n < 100; n++) {
      const lines = pool
        .filter(() => r(3) > 0)
        .map((id) => {
          const a = 1 + r(5_000_000);
          return r(2) === 0
            ? { account: { id }, debit: a, credit: 0 }
            : { account: { id }, debit: 0, credit: a };
        });
      if (lines.length === 0) continue;
      const original = postIds(lines);
      const rev: ReversalPostingInput = {
        id: uid(7901),
        sourceType: 'opening_balance',
        sourceId: original.sourceId,
        branchId: original.branchId,
        entryDate: original.entryDate,
        memo: original.memo,
        lines: original.lines.map((l) => ({
          accountId: 'id' in l.account ? l.account.id : (ids[l.account.key] as string),
          debit: l.debit,
          credit: l.credit,
          memo: l.memo,
        })),
      };
      const reversal = post({ sourceType: 'reversal', original: rev });
      expect(reversal).toMatchObject({
        sourceType: 'reversal',
        sourceId: original.sourceId,
        entryDate: '2026-11-01',
        reversesEntryId: uid(7901),
        total: original.total,
      });
      const asIds = (d: JournalEntryDraft): JournalEntryDraft => ({
        ...d,
        lines: d.lines.map((l) => ({
          ...l,
          account: 'key' in l.account ? { id: ids[l.account.key] as string } : l.account,
        })),
      });
      expect(ledger(asIds(original), reversal)).toEqual({});
    }
  });
});

// ───────────────────────────── assertBalancedEntry ─────────────────────────────

describe('assertBalancedEntry', () => {
  const good = (): JournalEntryDraft => ({
    sourceType: 'cash_in',
    sourceId: uid(1),
    branchId: BRANCH,
    entryDate: DATE,
    memo: null,
    reversesEntryId: null,
    total: 100,
    lines: [
      { lineNo: 1, account: { key: 'cash_on_hand' }, debit: 100, credit: 0, memo: null },
      { lineNo: 2, account: { key: 'petty_cash' }, debit: 0, credit: 100, memo: null },
    ],
  });
  const mutate = (f: (d: JournalEntryDraft) => void) => {
    const d = good();
    f(d);
    return d;
  };
  const l = (d: JournalEntryDraft, i: number) => d.lines[i] as JournalEntryDraft['lines'][number];

  it('accepts a valid draft', () => expect(() => assertBalancedEntry(good())).not.toThrow());

  it.each<[string, (d: JournalEntryDraft) => void]>([
    ['Σ debit ≠ Σ credit', (d) => (l(d, 1).credit = 99)],
    ['total ≠ Σ debit', (d) => (d.total = 101)],
    [
      'total 0',
      (d) => {
        d.total = 0;
        l(d, 0).debit = 0;
        l(d, 1).credit = 0;
      },
    ],
    [
      'a line with both sides',
      (d) => {
        l(d, 0).credit = 1;
        l(d, 1).credit = 101;
      },
    ],
    [
      'a line with neither side',
      (d) => d.lines.push({ lineNo: 3, account: { key: 'bank' }, debit: 0, credit: 0, memo: null }),
    ],
    [
      'a negative amount',
      (d) => {
        l(d, 0).debit = -100;
        l(d, 0).credit = 0;
      },
    ],
    [
      'a fractional amount',
      (d) => {
        l(d, 0).debit = 100.5;
        l(d, 1).credit = 100.5;
        d.total = 100.5;
      },
    ],
    ['a lineNo gap', (d) => (l(d, 1).lineNo = 3)],
    ['a single line', (d) => d.lines.pop()],
    [
      'duplicate account and side',
      (d) => {
        d.lines = [
          { lineNo: 1, account: { key: 'cash_on_hand' }, debit: 50, credit: 0, memo: null },
          { lineNo: 2, account: { key: 'cash_on_hand' }, debit: 50, credit: 0, memo: null },
          { lineNo: 3, account: { key: 'petty_cash' }, debit: 0, credit: 100, memo: null },
        ];
      },
    ],
  ])('rejects %s with UNBALANCED', (_n, f) =>
    expectPostingError(() => assertBalancedEntry(mutate(f)), 'UNBALANCED'),
  );

  it('the same account on both sides is allowed (one line per account per side)', () => {
    const d = mutate((x) => {
      x.total = 150;
      x.lines = [
        { lineNo: 1, account: { key: 'cash_on_hand' }, debit: 150, credit: 0, memo: null },
        { lineNo: 2, account: { key: 'cash_on_hand' }, debit: 0, credit: 50, memo: null },
        { lineNo: 3, account: { key: 'petty_cash' }, debit: 0, credit: 100, memo: null },
      ];
    });
    expect(() => assertBalancedEntry(d)).not.toThrow();
  });

  it('an unknown sourceType throws INCONSISTENT_INPUT', () => {
    expectPostingError(
      () => buildJournalEntry({ sourceType: 'transfer' } as unknown as PostingEventInput),
      'INCONSISTENT_INPUT',
    );
  });
});
