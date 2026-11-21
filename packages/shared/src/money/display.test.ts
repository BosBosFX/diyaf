import { describe, expect, it } from 'vitest';
import { RECEIPT_LABELS } from '../receipt/labels';
import {
  CURRENCY_SPOKEN,
  CURRENCY_TEXT,
  SAUDI_RIYAL_SIGN,
  formatHalalas,
  formatMoneyParts,
  type MoneyDisplay,
  type MoneyLocale,
} from './index';

const LRI = '⁦';
const PDI = '⁩';
const stripIsolates = (s: string) => s.replace(/[⁦⁩]/g, '');

describe('SAUDI_RIYAL_SIGN / labels', () => {
  it('is exactly U+20C1 (never U+FDFC or a private-use glyph)', () => {
    expect(SAUDI_RIYAL_SIGN).toHaveLength(1);
    expect(SAUDI_RIYAL_SIGN.codePointAt(0)).toBe(0x20c1);
    expect(SAUDI_RIYAL_SIGN).not.toBe('﷼');
  });

  it('the receipt currency label is the same object as CURRENCY_TEXT (#124, one source)', () => {
    expect(RECEIPT_LABELS.currency).toBe(CURRENCY_TEXT);
    expect(CURRENCY_TEXT).toEqual({ ar: 'ر.س', en: 'SAR' });
    expect(CURRENCY_SPOKEN).toEqual({ ar: 'ريال سعودي', en: 'Saudi riyal' });
  });
});

describe('formatMoneyParts: worked examples (125000 halalas = 1,250.00 SAR)', () => {
  it("('ar','sign'): sign first, LTR isolate", () => {
    expect(formatMoneyParts(125000, { locale: 'ar', display: 'sign' })).toEqual({
      number: '1,250.00',
      currency: '⃁',
      order: 'currency-number',
      dir: 'ltr',
      text: `⃁ ${LRI}1,250.00${PDI}`,
      spoken: 'ريال سعودي',
    });
  });

  it("('en','sign'): same as ar except spoken", () => {
    const ar = formatMoneyParts(125000, { locale: 'ar', display: 'sign' });
    const en = formatMoneyParts(125000, { locale: 'en', display: 'sign' });
    expect(en).toEqual({ ...ar, spoken: 'Saudi riyal' });
  });

  it("('ar','text'): number first, label read last, RTL isolate", () => {
    expect(formatMoneyParts(125000, { locale: 'ar', display: 'text' })).toEqual({
      number: '1,250.00',
      currency: 'ر.س',
      order: 'number-currency',
      dir: 'rtl',
      text: `${LRI}1,250.00${PDI} ر.س`,
      spoken: 'ريال سعودي',
    });
  });

  it("('en','text'): number first, LTR (changed from 'SAR 1,250.00')", () => {
    expect(formatMoneyParts(125000, { locale: 'en', display: 'text' })).toEqual({
      number: '1,250.00',
      currency: 'SAR',
      order: 'number-currency',
      dir: 'ltr',
      text: `${LRI}1,250.00${PDI} SAR`,
      spoken: 'Saudi riyal',
    });
  });
});

describe('formatMoneyParts: edge cases', () => {
  it('negatives keep the ASCII "-" inside the number part (refunds, variances)', () => {
    const sign = formatMoneyParts(-2960, { locale: 'ar', display: 'sign' });
    expect(sign.number).toBe('-29.60');
    expect(sign.text).toBe(`⃁ ${LRI}-29.60${PDI}`);
    const text = formatMoneyParts(-2960, { locale: 'ar', display: 'text' });
    expect(text.text).toBe(`${LRI}-29.60${PDI} ر.س`);
  });

  it('zero (100 % discount) and -0 print 0.00, never -0.00', () => {
    expect(formatMoneyParts(0, { locale: 'ar', display: 'sign' }).number).toBe('0.00');
    expect(formatMoneyParts(-0, { locale: 'en', display: 'text' }).number).toBe('0.00');
  });

  it('single halala and large grouped amounts use Latin digits only', () => {
    expect(formatMoneyParts(1, { locale: 'ar', display: 'text' }).number).toBe('0.01');
    const big = formatMoneyParts(123456789012, { locale: 'ar', display: 'sign' }).number;
    expect(big).toBe('1,234,567,890.12');
    expect(big).toMatch(/^[0-9,.-]+$/);
  });

  it('throws RangeError on a non-integer, NaN or unsafe amount', () => {
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => formatMoneyParts(bad, { locale: 'ar', display: 'sign' })).toThrow(RangeError);
    }
  });

  it('text without isolates equals formatHalalas(currency: true) for every locale and sign', () => {
    const locales: MoneyLocale[] = ['ar', 'en'];
    for (const h of [0, 1, 5, 99, 100, 3780, 125000, -2960, -1, 123456789]) {
      for (const locale of locales) {
        const parts = formatMoneyParts(h, { locale, display: 'text' });
        expect(stripIsolates(parts.text)).toBe(formatHalalas(h, { locale, currency: true }));
      }
    }
  });

  it('text joins the parts in logical order with one U+0020 space', () => {
    const displays: MoneyDisplay[] = ['sign', 'text'];
    for (const display of displays) {
      for (const locale of ['ar', 'en'] as const) {
        const p = formatMoneyParts(-150, { locale, display });
        const num = `${LRI}${p.number}${PDI}`;
        const expected =
          p.order === 'currency-number' ? `${p.currency} ${num}` : `${num} ${p.currency}`;
        expect(p.text).toBe(expected);
        expect(p.text.split(' ')).toHaveLength(2);
      }
    }
  });
});
