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
import { splitVatInclusive } from '../vat';
import { orderAggregateSchema, type OrderAggregate } from '../schemas/sales';
import { requiresManagerApproval } from './discounts';
import { computeOrderTotals, orderAggregateIssues, recomputeOrder, toOrderDraft } from './totals';
import { OrderMathError, type OrderHeaderDraft } from './types';

const NO_DISCOUNT = { discountType: null, discountValue: null } as const;
const pct = (bp: number) => ({ discountType: 'percent', discountValue: bp }) as const;
const amt = (h: number) => ({ discountType: 'amount', discountValue: h }) as const;

function totals(d: Pick<OrderHeaderDraft, 'discountType' | 'discountValue'>, specs: LineSpec[]) {
  return computeOrderTotals(d, specs.map(line));
}

describe('computeOrderTotals: worked example (§9.1)', () => {
  it('shawarma 18.00 + cheese 3.00, qty 2, 10 % order discount', () => {
    const t = computeOrderTotals(workedOrder(), [workedLine()]);
    expect(t).toEqual({
      lines: [
        {
          modifiersUnitTotal: 300,
          gross: 4200,
          lineDiscount: 0,
          orderDiscountShare: 420,
          total: 3780,
          vatRateBp: 1500,
          net: 3287,
          vat: 493, // round(3780 × 15/115 = 493.04)
        },
      ],
      grossTotal: 4200,
      lineDiscountTotal: 0,
      orderDiscountAmount: 420,
      discountTotal: 420,
      netTotal: 3287,
      vatTotal: 493,
      total: 3780,
      uniformVatRateBp: 1500,
    });
    expect(requiresManagerApproval(t, 1000)).toBe(false); // exactly 10 %
  });
});

describe('computeOrderTotals: VAT per line, rounding', () => {
  it('empty cart → zeros (and no throw even with an order discount set)', () => {
    expect(computeOrderTotals(NO_DISCOUNT, [])).toMatchObject({
      total: 0,
      vatTotal: 0,
      lines: [],
      uniformVatRateBp: null,
    });
    expect(computeOrderTotals(amt(500), []).total).toBe(0);
  });

  it('3 × 1.00 SAR lines: 0.13 VAT each, 0.39 total (= VAT of 3.00 here)', () => {
    const t = totals(
      NO_DISCOUNT,
      [1, 2, 3].map((n) => ({ lineNo: n, unitPrice: 100 })),
    );
    expect(t.lines.map((l) => l.vat)).toEqual([13, 13, 13]);
    expect(t.vatTotal).toBe(39);
    expect(splitVatInclusive(300).vat).toBe(39);
    expect(t.netTotal).toBe(261);
  });

  it('VAT is per LINE (qty 3 × 1.00 is one line of 3.00), not per unit', () => {
    const t = totals(NO_DISCOUNT, [{ lineNo: 1, unitPrice: 100, qty: 3 }]);
    expect(t.lines[0]).toMatchObject({ gross: 300, vat: 39, net: 261 });
  });

  it('0.01 SAR lines carry 0 VAT (0.0013 rounds to 0); VAT of the total would be 0.13', () => {
    const specs = Array.from({ length: 100 }, (_, i) => ({ lineNo: i + 1, unitPrice: 1 }));
    const t = totals(NO_DISCOUNT, specs);
    expect(t.total).toBe(100);
    expect(t.vatTotal).toBe(0);
    expect(splitVatInclusive(100).vat).toBe(13);
  });

  it('documented gap: Σ line VAT can exceed VAT(total) by up to ⌊n/2⌋ halalas (ten 0.04 lines → 10 vs 5)', () => {
    const specs = Array.from({ length: 10 }, (_, i) => ({ lineNo: i + 1, unitPrice: 4 }));
    const t = totals(NO_DISCOUNT, specs);
    expect(t.lines.every((l) => l.vat === 1)).toBe(true); // 0.52 → 1
    expect(t.vatTotal).toBe(10);
    expect(splitVatInclusive(t.total).vat).toBe(5);
    expect(t.total).toBe(t.netTotal + t.vatTotal); // still no drift inside the order
  });

  it('gap stays within ⌊n/2⌋ over random carts (seeded)', () => {
    const r = rng(42);
    let maxGap = 0;
    for (let k = 0; k < 500; k++) {
      const n = 1 + r(12);
      const specs = Array.from({ length: n }, (_, i) => ({
        lineNo: i + 1,
        unitPrice: r(5000),
        qty: 1 + r(4),
      }));
      const t = totals(NO_DISCOUNT, specs);
      const gap = Math.abs(t.vatTotal - splitVatInclusive(t.total).vat);
      expect(gap).toBeLessThanOrEqual(Math.floor(n / 2));
      maxGap = Math.max(maxGap, gap);
    }
    expect(maxGap).toBeGreaterThan(0); // the gap is real, not theoretical
  });

  it('mixed VAT rates: uniformVatRateBp is null; zero-rated lines carry no VAT', () => {
    const t = totals(NO_DISCOUNT, [
      { lineNo: 1, unitPrice: 1150 },
      { lineNo: 2, unitPrice: 500, vatRateBp: 0 },
    ]);
    expect(t.uniformVatRateBp).toBeNull();
    expect(t.lines.map((l) => l.vat)).toEqual([150, 0]);
    expect(t.vatTotal).toBe(150);
  });
});

describe('computeOrderTotals: discounts', () => {
  it('line percent discount is half-up on the line gross: 10 % of 19.99 = 2.00', () => {
    const t = totals(NO_DISCOUNT, [
      { lineNo: 1, unitPrice: 1999, discount: { type: 'percent', value: 1000 } },
    ]);
    expect(t.lines[0]).toMatchObject({ gross: 1999, lineDiscount: 200, total: 1799 });
  });

  it('100 % line discount → a zero line with zero VAT, other lines unaffected', () => {
    const t = totals(NO_DISCOUNT, [
      { lineNo: 1, unitPrice: 2500, discount: { type: 'percent', value: 10000 } },
      { lineNo: 2, unitPrice: 1150 },
    ]);
    expect(t.lines[0]).toMatchObject({ lineDiscount: 2500, total: 0, vat: 0, net: 0 });
    expect(t).toMatchObject({
      grossTotal: 3650,
      discountTotal: 2500,
      total: 1150,
      vatTotal: 150,
      netTotal: 1000,
    });
  });

  it('100 % order discount → every line total, VAT and net are 0', () => {
    const t = totals(pct(10000), [
      { lineNo: 1, unitPrice: 1800, modifiers: [300], qty: 2 },
      { lineNo: 2, unitPrice: 999, discount: { type: 'amount', value: 99 } },
    ]);
    expect(t.lines.map((l) => [l.total, l.vat, l.net])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(t).toMatchObject({
      grossTotal: 5199,
      lineDiscountTotal: 99,
      orderDiscountAmount: 5100,
      discountTotal: 5199,
      total: 0,
    });
  });

  it('order amount discount equal to the base is allowed; one halala more throws', () => {
    const specs = [
      { lineNo: 1, unitPrice: 1000 },
      { lineNo: 2, unitPrice: 500 },
    ];
    expect(totals(amt(1500), specs).total).toBe(0);
    expect(() => totals(amt(1501), specs)).toThrow(OrderMathError);
    try {
      totals(amt(1501), specs);
    } catch (e) {
      expect((e as OrderMathError).code).toBe('order_discount_exceeds_base');
    }
  });

  it('order discount base excludes line discounts', () => {
    // bases: 1000 − 500 = 500 and 500 → B = 1000; 10 % = 100 split 50/50
    const t = totals(pct(1000), [
      { lineNo: 1, unitPrice: 1000, discount: { type: 'amount', value: 500 } },
      { lineNo: 2, unitPrice: 500 },
    ]);
    expect(t.orderDiscountAmount).toBe(100);
    expect(t.lines.map((l) => l.orderDiscountShare)).toEqual([50, 50]);
  });

  it('percent order discount is rounded once on the base, then split exactly', () => {
    // B = 333 × 3 = 999; 12.5 % = 124.875 → 125; shares 41.67 each → 42, 42, 41 (ties → lower lineNo)
    const t = totals(
      pct(1250),
      [1, 2, 3].map((n) => ({ lineNo: n, unitPrice: 333 })),
    );
    expect(t.orderDiscountAmount).toBe(125);
    expect(t.lines.map((l) => l.orderDiscountShare)).toEqual([42, 42, 41]);
  });

  it('largest-remainder ties go to the LOWER lineNo, regardless of input order', () => {
    // 1 halala over 3 equal bases → line 1 gets it
    const specs = [3, 1, 2].map((n) => ({ lineNo: n, unitPrice: 100 }));
    const t = totals(amt(1), specs);
    // result.lines[i] belongs to input i: input order is lineNo 3, 1, 2
    expect(t.lines.map((l) => l.orderDiscountShare)).toEqual([0, 1, 0]);
    // 2 halalas over 3 → lines 1 and 2
    expect(totals(amt(2), specs).lines.map((l) => l.orderDiscountShare)).toEqual([0, 1, 1]);
  });

  it('largest remainder beats lower index when remainders differ', () => {
    // bases 100 and 200, discount 2 → exact 0.667 / 1.333 → floor 0/1, remainders .667 / .333 → line 1 gets +1
    const t = totals(amt(2), [
      { lineNo: 1, unitPrice: 100 },
      { lineNo: 2, unitPrice: 200 },
    ]);
    expect(t.lines.map((l) => l.orderDiscountShare)).toEqual([1, 1]);
  });

  it('a 100 %-discounted line receives no order-discount share', () => {
    const t = totals(amt(100), [
      { lineNo: 1, unitPrice: 500, discount: { type: 'percent', value: 10000 } },
      { lineNo: 2, unitPrice: 500 },
    ]);
    expect(t.lines.map((l) => l.orderDiscountShare)).toEqual([0, 100]);
  });

  it.each([
    [{ discountType: 'percent', discountValue: 0 }, 'percent_out_of_range'],
    [{ discountType: 'percent', discountValue: 10001 }, 'percent_out_of_range'],
    [{ discountType: 'percent', discountValue: 12.5 }, 'percent_out_of_range'],
    [{ discountType: 'amount', discountValue: 0 }, 'amount_not_positive'],
    [{ discountType: 'amount', discountValue: null }, 'amount_not_positive'],
  ] as const)('invalid order discount %j → %s', (d, code) => {
    expect(() => totals(d, [{ lineNo: 1, unitPrice: 100 }])).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('line amount discount above the gross → line_discount_exceeds_gross', () => {
    expect(() =>
      totals(NO_DISCOUNT, [
        { lineNo: 1, unitPrice: 100, discount: { type: 'amount', value: 101 } },
      ]),
    ).toThrow(expect.objectContaining({ code: 'line_discount_exceeds_gross' }));
  });

  it('invalid qty → invalid_qty', () => {
    expect(() => totals(NO_DISCOUNT, [{ lineNo: 1, unitPrice: 100, qty: 0 }])).toThrow(
      expect.objectContaining({ code: 'invalid_qty' }),
    );
  });
});

describe('recomputeOrder / toOrderDraft', () => {
  it('fills computed fields, sorts lines by lineNo and sets orderId/branchId', () => {
    const order = orderBase();
    const agg = recomputeOrder(order, [
      line({ lineNo: 2, unitPrice: 500 }),
      line({ lineNo: 1, unitPrice: 1150 }),
    ]);
    expect(agg.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(agg.lines.every((l) => l.orderId === order.id && l.branchId === order.branchId)).toBe(
      true,
    );
    expect(agg.order).toMatchObject({
      grossTotal: 1650,
      total: 1650,
      vatTotal: 150 + 65,
      netTotal: 1650 - 215,
    });
    expect(orderAggregateSchema.safeParse(agg).success).toBe(true);
  });

  it('throws empty_order for no lines', () => {
    expect(() => recomputeOrder(orderBase(), [])).toThrow(
      expect.objectContaining({ code: 'empty_order' }),
    );
  });

  it('round-trips: recompute(toOrderDraft(agg)) = agg', () => {
    const agg = recomputeOrder(workedOrder(), [workedLine()]);
    const d = toOrderDraft(agg);
    expect(Object.keys(d.order)).not.toContain('total');
    expect(Object.keys(d.lines[0] ?? {})).not.toContain('vat');
    expect(Object.keys(d.lines[0] ?? {})).not.toContain('orderId');
    expect(recomputeOrder(d.order, d.lines)).toEqual(agg);
  });
});

describe('orderAggregateIssues', () => {
  const agg = () =>
    recomputeOrder(workedOrder(), [workedLine(), line({ lineNo: 2, unitPrice: 777 })]);

  it('[] for a consistent aggregate, in any line order', () => {
    const a = agg();
    expect(orderAggregateIssues(a)).toEqual([]);
    expect(orderAggregateIssues({ ...a, lines: [...a.lines].reverse() })).toEqual([]);
  });

  it('reports each tampered field with its path (index as given)', () => {
    const a = agg();
    const lines = a.lines.map((l) => ({ ...l }));
    const l2 = lines[1];
    if (!l2) throw new Error('missing');
    l2.vat += 1;
    l2.net -= 1; // still total = net + vat: only the recompute catches it
    const bad: OrderAggregate = {
      order: { ...a.order, vatTotal: a.order.vatTotal + 1, netTotal: a.order.netTotal - 1 },
      lines,
    };
    expect(orderAggregateIssues(bad)).toEqual([
      { path: ['order', 'vatTotal'], code: 'mismatch' },
      { path: ['order', 'netTotal'], code: 'mismatch' },
      { path: ['lines', 1, 'vat'], code: 'mismatch' },
      { path: ['lines', 1, 'net'], code: 'mismatch' },
    ]);
  });

  it('catches a moved discount share (allocation tampering)', () => {
    const a = agg();
    const lines = a.lines.map((l) => ({ ...l }));
    const [x, y] = lines;
    if (!x || !y) throw new Error('missing');
    x.orderDiscountShare += 1;
    y.orderDiscountShare -= 1;
    const issues = orderAggregateIssues({ ...a, lines });
    expect(issues.map((i) => i.path.join('.'))).toEqual(
      expect.arrayContaining(['lines.0.orderDiscountShare', 'lines.1.orderDiscountShare']),
    );
  });

  it('reports OrderMathError codes at the root', () => {
    const a = agg();
    expect(
      orderAggregateIssues({
        ...a,
        order: { ...a.order, discountType: 'amount', discountValue: 10 ** 9 },
      }),
    ).toEqual([{ path: [], code: 'order_discount_exceeds_base' }]);
  });
});

describe('property: every §2.2 invariant over random carts (seeded)', () => {
  it('2000 random carts satisfy orderAggregateSchema and the recompute check', () => {
    const r = rng(20261119);
    for (let k = 0; k < 2000; k++) {
      const n = 1 + r(8);
      const specs: LineSpec[] = Array.from({ length: n }, (_, i) => {
        const unitPrice = r(4) === 0 ? r(10) : r(20_000); // include tiny prices
        const qty = 1 + r(r(5) === 0 ? 50 : 4);
        const modifiers = Array.from({ length: r(3) }, () => (r(4) === 0 ? 0 : r(800)));
        const gross = (unitPrice + modifiers.reduce((s, m) => s + m, 0)) * qty;
        const roll = r(6);
        const discount =
          roll === 0
            ? { type: 'percent' as const, value: 1 + r(10_000) }
            : roll === 1 && gross > 0
              ? { type: 'amount' as const, value: 1 + r(gross) }
              : roll === 2
                ? { type: 'percent' as const, value: 10_000 }
                : null;
        return { lineNo: i + 1, unitPrice, qty, modifiers, discount, id: uid(50_000 + i) };
      });
      // given in a shuffled order: allocation must still follow lineNo
      const drafts = specs.map(line).sort(() => r(3) - 1);
      const base = drafts.reduce((s, d) => {
        const t = computeOrderTotals(NO_DISCOUNT, [d]);
        return s + t.total;
      }, 0);
      const roll = r(5);
      const header =
        roll === 0
          ? pct(1 + r(10_000))
          : roll === 1 && base > 0
            ? amt(1 + r(base))
            : roll === 2
              ? pct(10_000)
              : NO_DISCOUNT;
      const order = orderBase({
        ...header,
        discountReason: header.discountType ? 'promo' : null,
        id: uid(60_000 + k),
      });
      const agg = recomputeOrder(order, drafts);
      const parsed = orderAggregateSchema.safeParse(agg);
      if (!parsed.success) throw new Error(`cart ${k}: ${JSON.stringify(parsed.error.issues)}`);
      expect(orderAggregateIssues(agg)).toEqual([]);

      const o = agg.order;
      expect(o.total).toBe(o.grossTotal - o.discountTotal);
      expect(o.total).toBe(o.netTotal + o.vatTotal);
      let shares = 0;
      for (const l of agg.lines) {
        expect(l.total).toBe(l.gross - l.lineDiscount - l.orderDiscountShare);
        expect(l.total).toBe(l.net + l.vat);
        expect(l.total).toBeGreaterThanOrEqual(0);
        expect(l.vat).toBe(splitVatInclusive(l.total, l.vatRateBp).vat);
        shares += l.orderDiscountShare;
      }
      if (header.discountType === null) expect(shares).toBe(0);
    }
  });
});
