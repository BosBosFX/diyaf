import { describe, expect, it } from 'vitest';
import {
  HALALAS_PER_SAR,
  allocateProportionally,
  assertHalalas,
  formatHalalas,
  isHalalas,
  mulDivRoundHalfUp,
  parseSarToHalalas,
  percentOf,
  roundHalfUpDiv,
  sar,
} from './index';

const MAX = Number.MAX_SAFE_INTEGER; // 9007199254740991

/** Deterministic PRNG (mulberry32) for property-style loops. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('HALALAS_PER_SAR', () => {
  it('is 100', () => expect(HALALAS_PER_SAR).toBe(100));
});

describe('sar', () => {
  it.each([
    [12.5, 1250],
    ['7.05', 705],
    [0, 0],
    ['0', 0],
    [1, 100],
    ['12', 1200],
    ['12.5', 1250],
    ['12.50', 1250],
    ['0.01', 1],
    ['0.1', 10],
    [-3.5, -350],
    ['-0.05', -5],
    ['007.10', 710],
  ] as const)('sar(%j) = %d', (input, expected) => {
    expect(sar(input)).toBe(expected);
  });

  it('never uses float multiplication: values where x * 100 is inexact', () => {
    expect(0.29 * 100).not.toBe(29); // 28.999999999999996, the trap we avoid
    expect(sar(0.29)).toBe(29);
    expect(sar('0.29')).toBe(29);
    expect(1.15 * 100).not.toBe(115);
    expect(sar(1.15)).toBe(115);
    expect(sar(4.35)).toBe(435);
    // A computed float carrying binary noise is rejected, never silently rounded.
    expect(1.005 * 1000).toBe(1004.9999999999999);
    expect(() => sar(1.005 * 1000)).toThrow(RangeError);
  });

  it('round-trips every 2-decimal literal from 0.00 to 100.00 (number and string)', () => {
    const violations: string[] = [];
    for (let h = 0; h <= 10000; h++) {
      const text = `${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}`;
      if (sar(text) !== h) violations.push(`sar('${text}') = ${sar(text)}`);
      if (sar(Number(text)) !== h) violations.push(`sar(${text}) = ${sar(Number(text))}`);
    }
    expect(violations).toEqual([]);
  });

  it('returns 0, not -0, for negative zero', () => {
    expect(Object.is(sar(-0), 0)).toBe(true);
    expect(Object.is(sar('-0.00'), 0)).toBe(true);
  });

  it('throws RangeError on more than 2 decimals (sar(1.005) is ambiguous, so it throws)', () => {
    expect(() => sar(1.005)).toThrow(RangeError);
    expect(() => sar('1.005')).toThrow(RangeError);
    expect(() => sar('0.001')).toThrow(RangeError);
    expect(() => sar(0.1 + 0.2)).toThrow(RangeError); // '0.30000000000000004'
  });

  it('throws RangeError on NaN, Infinity and exponent forms', () => {
    expect(() => sar(Number.NaN)).toThrow(RangeError);
    expect(() => sar(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => sar(Number.NEGATIVE_INFINITY)).toThrow(RangeError);
    expect(() => sar(1e21)).toThrow(RangeError);
    expect(() => sar(1e-7)).toThrow(RangeError);
    expect(() => sar('1e3')).toThrow(RangeError);
  });

  it('throws RangeError on malformed strings (it is strict; parseSarToHalalas is lenient)', () => {
    for (const bad of [
      '',
      ' ',
      ' 1',
      '1 ',
      '+1',
      '1.',
      '.5',
      '1,000',
      '١٢',
      'abc',
      '--1',
      '1.2.3',
    ]) {
      expect(() => sar(bad), bad).toThrow(RangeError);
    }
  });

  it('throws on non number/string at runtime', () => {
    expect(() => sar(null as unknown as number)).toThrow(RangeError);
  });

  it('handles the safe-integer boundary and rejects unsafe results', () => {
    expect(sar('90071992547409.91')).toBe(MAX);
    expect(sar('-90071992547409.91')).toBe(-MAX);
    expect(() => sar('90071992547409.92')).toThrow(RangeError);
    expect(() => sar(90071992547410)).toThrow(RangeError);
    expect(() => sar(Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });
});

describe('isHalalas / assertHalalas', () => {
  it('accepts safe integers of any sign', () => {
    for (const v of [0, 1, -1, 1250, MAX, -MAX]) expect(isHalalas(v)).toBe(true);
  });

  it('rejects fractions, unsafe ints, NaN, Infinity and non-numbers', () => {
    for (const v of [
      0.5,
      12.5,
      MAX + 1,
      -MAX - 1,
      2 ** 60,
      NaN,
      Infinity,
      '100',
      null,
      undefined,
      10n,
    ]) {
      expect(isHalalas(v)).toBe(false);
    }
  });

  it('assertHalalas throws a RangeError naming the label', () => {
    expect(() => assertHalalas(1.5, 'price')).toThrow(/price/);
    expect(() => assertHalalas(1.5)).toThrow(RangeError);
    expect(() => assertHalalas(MAX + 1)).toThrow(RangeError);
    expect(() => assertHalalas(42)).not.toThrow();
  });
});

describe('formatHalalas', () => {
  it('defaults to ar, no currency, latin digits, 2 decimals, thousands separators', () => {
    expect(formatHalalas(125000)).toBe('1,250.00');
    expect(formatHalalas(0)).toBe('0.00');
    expect(formatHalalas(5)).toBe('0.05');
    expect(formatHalalas(50)).toBe('0.50');
    expect(formatHalalas(99999)).toBe('999.99');
    expect(formatHalalas(100000)).toBe('1,000.00');
    expect(formatHalalas(123456789)).toBe('1,234,567.89');
  });

  it('adds the currency per locale, number first in both (M6, #129)', () => {
    expect(formatHalalas(125000, { currency: true })).toBe('1,250.00 ر.س');
    expect(formatHalalas(125000, { locale: 'ar', currency: true })).toBe('1,250.00 ر.س');
    expect(formatHalalas(125000, { locale: 'en', currency: true })).toBe('1,250.00 SAR');
    expect(formatHalalas(125000, { locale: 'en' })).toBe('1,250.00');
  });

  it('renders Arabic-Indic digits with Arabic separators', () => {
    expect(formatHalalas(125000, { digits: 'arab' })).toBe('١٬٢٥٠٫٠٠');
    expect(formatHalalas(705, { digits: 'arab', currency: true })).toBe('٧٫٠٥ ر.س');
    expect(formatHalalas(1234567890, { digits: 'arab', locale: 'en', currency: true })).toBe(
      '١٢٬٣٤٥٬٦٧٨٫٩٠ SAR',
    );
  });

  it('shows negatives with a leading "-"', () => {
    expect(formatHalalas(-125000)).toBe('-1,250.00');
    expect(formatHalalas(-5)).toBe('-0.05');
    expect(formatHalalas(-125000, { currency: true })).toBe('-1,250.00 ر.س');
    expect(formatHalalas(-125000, { currency: true, locale: 'en' })).toBe('-1,250.00 SAR');
    expect(formatHalalas(-705, { digits: 'arab' })).toBe('-٧٫٠٥');
  });

  it('never prints -0.00', () => {
    expect(formatHalalas(-0)).toBe('0.00');
  });

  it('formats the safe-integer extremes exactly', () => {
    expect(formatHalalas(MAX)).toBe('90,071,992,547,409.91');
    expect(formatHalalas(-MAX)).toBe('-90,071,992,547,409.91');
  });

  it('round-trips with parseSarToHalalas for a sweep of values', () => {
    const rand = prng(7);
    const violations: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const h = Math.floor(rand() * 1e12);
      for (const digits of ['latn', 'arab'] as const) {
        const text = formatHalalas(h, { digits });
        if (parseSarToHalalas(text) !== h) violations.push(`${h} → '${text}'`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('throws on non-integer amounts', () => {
    expect(() => formatHalalas(12.5)).toThrow(RangeError);
    expect(() => formatHalalas(NaN)).toThrow(RangeError);
  });
});

describe('parseSarToHalalas', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    ['12.50', 1250],
    ['1,250.00', 125000],
    ['1,250', 125000],
    ['1,234,567.89', 123456789],
    ['0', 0],
    ['0.01', 1],
    ['  7.05  ', 705],
    ['١٢', 1200],
    ['١٢٫٥', 1250],
    ['١٬٢٥٠٫٠٠', 125000],
    ['١,٢٥٠.٠٠', 125000],
    ['۱۲٫۵۰', 1250], // Persian (extended Arabic-Indic) digits
    ['‏١٢٫٥‎', 1250], // bidi marks from copy/paste
    ['0.29', 29],
    ['90071992547409.91', MAX],
  ] as const)('parseSarToHalalas(%j) = %d', (input, expected) => {
    expect(parseSarToHalalas(input)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    'abc',
    '12.345', // > 2 decimals
    '١٢٫٣٤٥',
    '-5', // negatives rejected for user input
    '+5',
    '1e3',
    '.5',
    '12.',
    '12,50', // European decimal comma: rejected, not read as 1,250
    '1,25',
    '1,2500',
    ',125',
    '1,,250',
    '12 50',
    '1.250,00',
    '12.5 ر.س',
    'SAR 12',
    '90071992547409.92', // unsafe
    '99999999999999999999',
  ])('parseSarToHalalas(%j) = null', (input) => {
    expect(parseSarToHalalas(input)).toBeNull();
  });

  it('returns null for non-string input at runtime', () => {
    expect(parseSarToHalalas(12 as unknown as string)).toBeNull();
  });
});

describe('roundHalfUpDiv', () => {
  it.each([
    [15, 10, 2],
    [14, 10, 1],
    [16, 10, 2],
    [25, 10, 3],
    [-15, 10, -2], // half away from zero
    [-14, 10, -1],
    [-16, 10, -2],
    [-25, 10, -3],
    [0, 7, 0],
    [1, 2, 1],
    [-1, 2, -1],
    [1, 3, 0],
    [2, 3, 1],
    [-2, 3, -1],
    [100, 1, 100],
    [MAX, 1, MAX],
    [MAX, 2, 4503599627370496], // .5 rounds up
    [-MAX, 2, -4503599627370496],
    [MAX, MAX, 1],
    [1, MAX, 0],
  ] as const)('roundHalfUpDiv(%d, %d) = %d', (n, d, expected) => {
    expect(roundHalfUpDiv(n, d)).toBe(expected);
  });

  it('is odd-symmetric and never returns -0', () => {
    const violations: string[] = [];
    for (let n = -500; n <= 500; n++) {
      for (const d of [1, 2, 3, 7, 10, 23, 100, 11500]) {
        const q = roundHalfUpDiv(n, d);
        const at = `${n}/${d} = ${q}`;
        if (!Object.is(roundHalfUpDiv(-n, d), q === 0 ? 0 : -q)) violations.push(`${at}: not odd`);
        if (Object.is(q, -0)) violations.push(`${at}: -0`);
        // |n/d - q| <= 1/2, and exactly 1/2 only when rounding away from zero
        const diff2 = Math.abs(2 * n - 2 * q * d);
        if (diff2 > d) violations.push(`${at}: off by > ½`);
        if (diff2 === d && Math.abs(q * d) <= Math.abs(n)) violations.push(`${at}: tie toward 0`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('rejects non-integers, unsafe integers and non-positive denominators', () => {
    expect(() => roundHalfUpDiv(1.5, 2)).toThrow(RangeError);
    expect(() => roundHalfUpDiv(1, 2.5)).toThrow(RangeError);
    expect(() => roundHalfUpDiv(MAX + 1, 2)).toThrow(RangeError);
    expect(() => roundHalfUpDiv(2 ** 60, 2)).toThrow(RangeError);
    expect(() => roundHalfUpDiv(1, 0)).toThrow(RangeError);
    expect(() => roundHalfUpDiv(1, -2)).toThrow(RangeError);
    expect(() => roundHalfUpDiv(NaN, 2)).toThrow(RangeError);
  });
});

describe('mulDivRoundHalfUp', () => {
  it('matches roundHalfUpDiv when the product is safe', () => {
    expect(mulDivRoundHalfUp(1150, 1500, 11500)).toBe(150);
    expect(mulDivRoundHalfUp(-15, 1, 10)).toBe(-2);
  });

  it('is exact via BigInt when the product exceeds 2^53', () => {
    // MAX * 1500 / 11500 = 1174852076705346.65… → …347
    expect(mulDivRoundHalfUp(MAX, 1500, 11500)).toBe(1174852076705347);
    expect(mulDivRoundHalfUp(-MAX, 1500, 11500)).toBe(-1174852076705347);
    expect(mulDivRoundHalfUp(MAX, MAX, MAX)).toBe(MAX);
  });

  it('throws when the result is unsafe', () => {
    expect(() => mulDivRoundHalfUp(MAX, 2, 1)).toThrow(RangeError);
  });
});

describe('percentOf', () => {
  it.each([
    [10000, 1500, 1500],
    [1999, 1000, 200], // 199.9
    [1995, 1000, 200], // 199.5 → half up
    [1994, 1000, 199],
    [5, 1000, 1], // 0.5 → 1
    [4, 1000, 0],
    [-5, 1000, -1], // away from zero
    [12345, 0, 0],
    [12345, 10000, 12345], // 100 %
    [0, 5000, 0],
    [10, 1500, 2], // 1.5 → 2
  ] as const)('percentOf(%d, %d bp) = %d', (amount, bp, expected) => {
    expect(percentOf(amount, bp)).toBe(expected);
  });

  it('is exact for large amounts (BigInt path)', () => {
    expect(percentOf(MAX, 10000)).toBe(MAX);
    expect(percentOf(MAX, 5000)).toBe(4503599627370496);
  });

  it('rejects bad inputs', () => {
    expect(() => percentOf(1.5, 1000)).toThrow(RangeError);
    expect(() => percentOf(100, -1)).toThrow(RangeError);
    expect(() => percentOf(100, 12.5)).toThrow(RangeError);
    expect(() => percentOf(MAX, 20000)).toThrow(RangeError); // result unsafe
  });
});

describe('allocateProportionally', () => {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  it('splits exactly when divisible', () => {
    expect(allocateProportionally(100, [1, 1, 2])).toEqual([25, 25, 50]);
    expect(allocateProportionally(600, [1000, 2000, 3000])).toEqual([100, 200, 300]);
  });

  it('gives the leftover to the largest remainders', () => {
    // 100 * [2,3,5]/10 exact; 10 * [3,3,4]/10 exact; 100 over [1,2] = 33.3, 66.6 → [33, 67]
    expect(allocateProportionally(100, [1, 2])).toEqual([33, 67]);
    // 7 over [5,3,2] = 3.5, 2.1, 1.4 → floors 3,2,1 (6), leftover 1 → index 0 (rem .5)
    expect(allocateProportionally(7, [5, 3, 2])).toEqual([4, 2, 1]);
  });

  it('breaks ties toward the lower index', () => {
    expect(allocateProportionally(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateProportionally(2, [1, 1, 1])).toEqual([1, 1, 0]);
    expect(allocateProportionally(1, [5, 5])).toEqual([1, 0]);
  });

  it('all-zero weights → equal split, remainder to lower indices', () => {
    expect(allocateProportionally(10, [0, 0, 0])).toEqual([4, 3, 3]);
    expect(allocateProportionally(9, [0, 0, 0])).toEqual([3, 3, 3]);
    expect(allocateProportionally(0, [0, 0])).toEqual([0, 0]);
    expect(allocateProportionally(-10, [0, 0, 0])).toEqual([-4, -3, -3]);
  });

  it('gives zero weights nothing when some weight is positive', () => {
    expect(allocateProportionally(101, [0, 3, 0, 7])).toEqual([0, 30, 0, 71]);
  });

  it('handles 0 total, a single weight and empty weights', () => {
    expect(allocateProportionally(0, [5, 7])).toEqual([0, 0]);
    expect(allocateProportionally(999, [42])).toEqual([999]);
    expect(allocateProportionally(0, [])).toEqual([]);
    expect(() => allocateProportionally(1, [])).toThrow(RangeError);
  });

  it('negative totals mirror the positive allocation (refunds)', () => {
    expect(allocateProportionally(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocateProportionally(-7, [5, 3, 2])).toEqual([-4, -2, -1]);
    const r = allocateProportionally(-0, [1, 2]);
    expect(r.every((x) => !Object.is(x, -0))).toBe(true);
  });

  it('100 % discount allocation: shares equal the weights', () => {
    const lines = [1150, 2300, 999, 1];
    expect(allocateProportionally(sum(lines), lines)).toEqual(lines);
  });

  it('split payment example: 100.00 SAR order paid 60 % card / 40 % cash by weight', () => {
    expect(allocateProportionally(10000, [6, 4])).toEqual([6000, 4000]);
    expect(allocateProportionally(10001, [6, 4])).toEqual([6001, 4000]);
  });

  it('is exact for huge inputs (BigInt path)', () => {
    // MAX * MAX / (2·MAX + 1) = 4503599627370495.25 for each of the first two; the third's
    // quota is 0.4999…, so it takes the single leftover halala (largest remainder).
    const r = allocateProportionally(MAX, [MAX, MAX, 1]);
    expect(r).toEqual([4503599627370495, 4503599627370495, 1]);
    expect(r.reduce((a, b) => a + BigInt(b), 0n)).toBe(BigInt(MAX));
  });

  it('property: Σ = total, shares within 1 of the exact quota, share <= weight when total <= Σw', () => {
    const rand = prng(42);
    const violations: string[] = [];
    for (let iter = 0; iter < 5000; iter++) {
      const n = 1 + Math.floor(rand() * 8);
      const weights = Array.from({ length: n }, () =>
        rand() < 0.2 ? 0 : Math.floor(rand() * 100000),
      );
      const W = sum(weights);
      const total = Math.floor((rand() * 2 - 0.5) * (W || 1000)); // includes negatives and > W
      const shares = allocateProportionally(total, weights);
      const at = `allocate(${total}, [${weights.join(',')}]) = [${shares.join(',')}]`;
      if (shares.length !== n) violations.push(`${at}: length`);
      if (sum(shares) !== total) violations.push(`${at}: sum`);
      for (let i = 0; i < n; i++) {
        const s = shares[i] ?? NaN;
        const w = weights[i] ?? NaN;
        if (!Number.isSafeInteger(s)) violations.push(`${at}: [${i}] not a safe integer`);
        if (W > 0) {
          const quota = (Math.abs(total) * w) / W;
          if (Math.abs(Math.abs(s) - quota) >= 1) violations.push(`${at}: [${i}] off quota`);
          if (w === 0 && s !== 0) violations.push(`${at}: [${i}] zero weight got ${s}`);
          if (total >= 0 && total <= W && s > w) violations.push(`${at}: [${i}] exceeds weight`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('rejects negative, fractional or unsafe weights and totals', () => {
    expect(() => allocateProportionally(10, [1, -1])).toThrow(RangeError);
    expect(() => allocateProportionally(10, [1.5])).toThrow(RangeError);
    expect(() => allocateProportionally(10, [MAX + 1])).toThrow(RangeError);
    expect(() => allocateProportionally(1.5, [1])).toThrow(RangeError);
  });
});
