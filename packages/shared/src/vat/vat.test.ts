import { describe, expect, it } from 'vitest';
import { VAT_RATE_BP } from '../constants';
import { allocateProportionally, sar } from '../money';
import { splitVatInclusive, sumVatSplits, vatOnNet, type VatSplit } from './index';

const MAX = Number.MAX_SAFE_INTEGER;

describe('splitVatInclusive (15 % default)', () => {
  it('uses VAT_RATE_BP = 1500 by default', () => {
    expect(VAT_RATE_BP).toBe(1500);
    expect(splitVatInclusive(1150)).toEqual(splitVatInclusive(1150, 1500));
  });

  it.each([
    // gross, net, vat   (exact VAT = gross × 15/115 = gross × 3/23)
    [1150, 1000, 150], // 11.50 SAR → 10.00 + 1.50
    [100, 87, 13], // 13.04 → 13
    [1, 1, 0], // 0.13 → 0
    [0, 0, 0],
    [4, 3, 1], // 0.52 → 1
    [3, 3, 0], // 0.39 → 0
    [7, 6, 1], // 0.91 → 1
    [23, 20, 3], // exactly 3
    [2300, 2000, 300], // 23.00 SAR
    [2500, 2174, 326], // 25.00 SAR: 326.09 → 326
    [1999, 1738, 261], // 19.99 SAR: 260.74 → 261
    [11500, 10000, 1500],
    [100000, 86957, 13043], // 1,000.00 SAR: 13043.48 → 13043
  ] as const)('gross %d → net %d + vat %d', (gross, net, vat) => {
    expect(splitVatInclusive(gross)).toEqual({ gross, net, vat });
  });

  it('property: gross = net + vat and |vat − exact| <= ½ for every gross 0..100000', () => {
    // One expect at the end: 100k+ expect() calls made this test slow enough to time out.
    const violations: string[] = [];
    for (let g = 0; g <= 100000; g++) {
      const s = splitVatInclusive(g);
      if (s.gross !== g) violations.push(`${g}: gross ${s.gross}`);
      if (s.net + s.vat !== g) violations.push(`${g}: net ${s.net} + vat ${s.vat} != gross`);
      // |vat − 3g/23| <= ½  ⇔  |46·vat − 6g| <= 23
      if (Math.abs(46 * s.vat - 6 * g) > 23) violations.push(`${g}: vat ${s.vat} off by > ½`);
      if (s.vat < 0) violations.push(`${g}: negative vat ${s.vat}`);
      if (s.net < s.vat) violations.push(`${g}: net ${s.net} < vat ${s.vat}`);
    }
    expect(violations).toEqual([]);
  });

  it('at 15 % an exact half never occurs (vat = 3g/23 and 23 is odd), so no tie policy is hit', () => {
    const ties: number[] = [];
    for (let g = 0; g <= 100000; g++) if (2 * ((g * 1500) % 11500) === 11500) ties.push(g);
    expect(ties).toEqual([]);
  });

  it('refund lines mirror sale lines exactly: split(-g) = -split(g)', () => {
    const violations: string[] = [];
    for (let g = 0; g <= 20000; g++) {
      const pos = splitVatInclusive(g);
      const neg = splitVatInclusive(-g);
      // Object.is also catches -0 leaking out for g = 0
      if (
        !Object.is(neg.gross, -g || 0) ||
        !Object.is(neg.net, -pos.net || 0) ||
        !Object.is(neg.vat, -pos.vat || 0)
      ) {
        violations.push(`${g}: ${JSON.stringify(pos)} vs ${JSON.stringify(neg)}`);
      }
    }
    expect(violations).toEqual([]);
    expect(splitVatInclusive(-1150)).toEqual({ gross: -1150, net: -1000, vat: -150 });
    expect(Object.is(splitVatInclusive(-0).gross, 0)).toBe(true);
  });

  it('handles large values exactly (BigInt path beyond 2^53 / 1500)', () => {
    // 1,000,000,000.00 SAR = 1e11 halalas: product is safe
    expect(splitVatInclusive(1e11)).toEqual({ gross: 1e11, net: 86956521739, vat: 13043478261 });
    // 2^53 − 1: product 1.35e19 is unsafe → BigInt path; vat = round(1174852076705346.65) = …347
    expect(splitVatInclusive(MAX)).toEqual({
      gross: MAX,
      net: MAX - 1174852076705347,
      vat: 1174852076705347,
    });
    expect(splitVatInclusive(-MAX).vat).toBe(-1174852076705347);
  });

  it('other rates: 0 %, 5 %, 100 % and a .5 tie', () => {
    expect(splitVatInclusive(1150, 0)).toEqual({ gross: 1150, net: 1150, vat: 0 });
    expect(splitVatInclusive(1050, 500)).toEqual({ gross: 1050, net: 1000, vat: 50 });
    expect(splitVatInclusive(200, 10000)).toEqual({ gross: 200, net: 100, vat: 100 });
    // 100 % rate: g·10000/20000 = g/2 → ties at odd g round half up (away from zero)
    expect(splitVatInclusive(3, 10000)).toEqual({ gross: 3, net: 1, vat: 2 });
    expect(splitVatInclusive(-3, 10000)).toEqual({ gross: -3, net: -1, vat: -2 });
  });

  it('rejects non-integer, unsafe and invalid-rate inputs', () => {
    expect(() => splitVatInclusive(11.5)).toThrow(RangeError);
    expect(() => splitVatInclusive(MAX + 1)).toThrow(RangeError);
    expect(() => splitVatInclusive(NaN)).toThrow(RangeError);
    expect(() => splitVatInclusive(100, -1)).toThrow(RangeError);
    expect(() => splitVatInclusive(100, 15.5)).toThrow(RangeError);
  });
});

describe('vatOnNet', () => {
  it.each([
    [1000, 150],
    [10, 2], // 1.5 → 2 (half up)
    [-10, -2], // half away from zero
    [3, 0], // 0.45 → 0
    [4, 1], // 0.6 → 1
    [0, 0],
    [8696, 1304], // 1304.4 → 1304
  ] as const)('vatOnNet(%d) = %d', (net, vat) => {
    expect(vatOnNet(net)).toBe(vat);
  });

  it('accepts a custom rate', () => {
    expect(vatOnNet(1000, 500)).toBe(50);
    expect(vatOnNet(1000, 0)).toBe(0);
  });

  it('is exact for large values and rejects unsafe results', () => {
    expect(vatOnNet(1e13)).toBe(1.5e12);
    expect(vatOnNet(MAX - 1)).toBe(1351079888211149); // (2^53 − 2)·0.15 = …148.5 → …149 (tie, BigInt path)
    expect(() => vatOnNet(MAX, 1_000_000)).toThrow(RangeError);
    expect(() => vatOnNet(1.5)).toThrow(RangeError);
  });

  it('gross-from-net then split back can differ by rounding (documented, expected)', () => {
    // An expense of net 1.00 SAR: vat 0.15 → gross 1.15; extracting VAT from 1.15 gives 0.15 again.
    expect(splitVatInclusive(100 + vatOnNet(100))).toEqual({ gross: 115, net: 100, vat: 15 });
  });
});

describe('sumVatSplits', () => {
  it('sums field-wise', () => {
    const lines = [1150, 100, 1, 2500].map((g) => splitVatInclusive(g));
    expect(sumVatSplits(lines)).toEqual({ gross: 3751, net: 3262, vat: 489 });
  });

  it('returns zeros for an empty list', () => {
    expect(sumVatSplits([])).toEqual({ gross: 0, net: 0, vat: 0 });
  });

  it('per-line rounding: order VAT is Σ line VAT, not VAT of the order total (no drift)', () => {
    // 7 lines of 0.04 SAR: each line VAT is 0.52 → 1, so Σ line VAT = 7, while extracting VAT
    // from the 0.28 total would give 3.65 → 4. The receipt shows 7 and the totals still balance.
    const seven = Array.from({ length: 7 }, () => splitVatInclusive(4));
    const total = sumVatSplits(seven);
    expect(total).toEqual({ gross: 28, net: 21, vat: 7 });
    expect(splitVatInclusive(28).vat).toBe(4); // the order-level figure we deliberately do NOT use
    expect(total.gross).toBe(total.net + total.vat);
  });

  it('refund (negative) splits cancel the sale exactly', () => {
    const sale = [1999, 2500, 7].map((g) => splitVatInclusive(g));
    const refund = [1999, 2500, 7].map((g) => splitVatInclusive(-g));
    expect(sumVatSplits([...sale, ...refund])).toEqual({ gross: 0, net: 0, vat: 0 });
  });

  it('rejects inconsistent or non-integer splits', () => {
    const bad: VatSplit = { gross: 100, net: 80, vat: 13 };
    expect(() => sumVatSplits([bad])).toThrow(/inconsistent/);
    expect(() => sumVatSplits([{ gross: 1.5, net: 1.5, vat: 0 }])).toThrow(RangeError);
  });

  it('rejects totals beyond the safe range', () => {
    const big = splitVatInclusive(MAX);
    expect(() => sumVatSplits([big, big])).toThrow(RangeError);
  });
});

describe('worked receipt examples (discount before VAT, per-line rounding)', () => {
  /** Line gross after its share of an order discount, then per-line VAT. */
  function receipt(lineGross: number[], discount: number) {
    const shares = allocateProportionally(discount, lineGross);
    const lines = lineGross.map((g, i) => splitVatInclusive(g - (shares[i] ?? 0)));
    return { lines, totals: sumVatSplits(lines) };
  }

  it('no discount: 2 × shawarma 18.00 + 1 × juice 7.50', () => {
    const { lines, totals } = receipt([sar('36.00'), sar('7.50')], 0);
    expect(lines).toEqual([
      { gross: 3600, net: 3130, vat: 470 }, // 469.57 → 470
      { gross: 750, net: 652, vat: 98 }, // 97.83 → 98
    ]);
    expect(totals).toEqual({ gross: 4350, net: 3782, vat: 568 });
  });

  it('10 % order discount allocated across lines before VAT', () => {
    const gross = [3600, 750];
    const discount = 435; // 10 % of 43.50
    const { lines, totals } = receipt(gross, discount);
    expect(lines.map((l) => l.gross)).toEqual([3240, 675]);
    expect(totals.gross).toBe(4350 - 435);
    expect(totals.vat).toBe(lines.reduce((s, l) => s + l.vat, 0));
    expect(totals.gross).toBe(totals.net + totals.vat);
  });

  it('100 % discount: every line and the total are zero, VAT zero', () => {
    const { lines, totals } = receipt([3600, 750, 1], 4351);
    expect(lines.every((l) => l.gross === 0 && l.vat === 0 && l.net === 0)).toBe(true);
    expect(totals).toEqual({ gross: 0, net: 0, vat: 0 });
  });

  it('awkward discount that does not divide evenly still sums exactly', () => {
    const gross = [1001, 1001, 1001];
    const { lines, totals } = receipt(gross, 100);
    // shares 33.33 each → [33, 33, 33] + 1 leftover to index 0 (tie → lower index) = [34, 33, 33]
    expect(lines.map((l) => l.gross)).toEqual([967, 968, 968]);
    expect(totals.gross).toBe(2903);
  });
});
