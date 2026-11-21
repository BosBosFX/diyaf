import type { Halalas } from './index';
// Runtime cycle with ./index is safe: formatHalalas is only called inside functions.
import { formatHalalas } from './index';

/*
 * Money DISPLAY contract (M6, ARCHITECTURE §15.1, decisions #129 and #133). Owner:
 * accounting-zatca-specialist (implementation + tests). Pure, deterministic, no Intl, no DOM.
 *
 * The ONE formatter every screen and printout uses to show an amount (web `Amount` component,
 * receipt, X/Z, A4 reports, plain-text toasts/aria). CSV never uses it (plain machine numbers, #106).
 * Data and the ZATCA QR/hash keep the ISO code 'SAR' and plain decimals; nothing here is hashed.
 */

/** U+20C1 SAUDI RIYAL SIGN (Unicode 17.0). Never U+FDFC (RIAL SIGN), never a private-use glyph. */
export const SAUDI_RIYAL_SIGN = '⃁';

/**
 * Text currency label, used (a) as the fallback when the riyal-sign font is unavailable,
 * (b) wherever only plain text is possible (CSV headers, document titles), and
 * (c) as the receipt's `RECEIPT_LABELS.currency` (#124), which must stay equal to this.
 */
export const CURRENCY_TEXT = { ar: 'ر.س', en: 'SAR' } as const;

/** What a screen reader says for the sign (role="img" aria-label). */
export const CURRENCY_SPOKEN = { ar: 'ريال سعودي', en: 'Saudi riyal' } as const;

export type MoneyLocale = 'ar' | 'en';

/** U+2066 LEFT-TO-RIGHT ISOLATE and U+2069 POP DIRECTIONAL ISOLATE around the number in `text`. */
const LRI = '\u2066';
const PDI = '\u2069';

/**
 * 'sign' = U+20C1, placed LEFT of the number with one space in both languages (SAMA guideline):
 *          visually '⃁ 25.00' in AR and EN.
 * 'text' = the CURRENCY_TEXT label, NUMBER FIRST in both languages (user decision 2026-11-20):
 *          AR reads '25.00 ر.س' (rendered RTL, so the label sits visually left of the number);
 *          EN '25.00 SAR'.
 * The web picks 'sign' only when the bundled riyal font is confirmed loaded (§15.1.3).
 */
export type MoneyDisplay = 'sign' | 'text';

export interface MoneyParts {
  /**
   * Latin digits, ',' grouping, '.' and exactly 2 decimals, ASCII '-' first when negative:
   * '-1,250.00'. Always rendered in an LTR isolate.
   */
  number: string;
  /** SAUDI_RIYAL_SIGN ('sign') or CURRENCY_TEXT[locale] ('text'). */
  currency: string;
  /**
   * Logical (= reading) order of the two parts.
   * 'sign' → 'currency-number' (both locales); 'text' → 'number-currency' (both locales).
   */
  order: 'currency-number' | 'number-currency';
  /**
   * Direction of the isolate that wraps the whole amount:
   * 'sign' → 'ltr' (sign visually left); 'text' + ar → 'rtl' (label visually left, read last);
   * 'text' + en → 'ltr' (label visually right).
   */
  dir: 'ltr' | 'rtl';
  /**
   * The whole amount as one plain string in logical order, joined by one U+0020 space, with the
   * number wrapped in LRI (U+2066) … PDI (U+2069) so a minus sign survives inside RTL sentences:
   * sign: '⃁ ⁦1,250.00⁩'; text ar: '⁦1,250.00⁩ ر.س'; text en: '⁦1,250.00⁩ SAR'.
   * For aria-label, title, toasts and other plain-text contexts.
   */
  text: string;
  /** CURRENCY_SPOKEN[locale]: aria-label of the sign element. */
  spoken: string;
}

/**
 * Splits an amount into display parts. Deterministic; same digits rule as formatHalalas
 * (digits 'latn' only).
 * Examples (125000 halalas):
 *   ('ar','sign') → { number:'1,250.00', currency:'⃁', order:'currency-number', dir:'ltr' }
 *   ('en','sign') → same as ar except spoken
 *   ('ar','text') → { number:'1,250.00', currency:'ر.س', order:'number-currency', dir:'rtl' }
 *   ('en','text') → { number:'1,250.00', currency:'SAR', order:'number-currency', dir:'ltr' }
 *   -2960, ('ar','sign') → number '-29.60' (visually '⃁ -29.60').
 * @throws RangeError if `h` is not a safe integer.
 */
export function formatMoneyParts(
  h: Halalas,
  opts: { locale: MoneyLocale; display: MoneyDisplay },
): MoneyParts {
  // formatHalalas asserts the safe integer and gives '-1,250.00' (ASCII '-' first, latn digits).
  const number = formatHalalas(h, { digits: 'latn' });
  const locale: MoneyLocale = opts.locale === 'en' ? 'en' : 'ar';
  const spoken = CURRENCY_SPOKEN[locale];
  const isolated = `${LRI}${number}${PDI}`;
  if (opts.display === 'sign') {
    return {
      number,
      currency: SAUDI_RIYAL_SIGN,
      order: 'currency-number',
      dir: 'ltr',
      text: `${SAUDI_RIYAL_SIGN} ${isolated}`,
      spoken,
    };
  }
  const currency = CURRENCY_TEXT[locale];
  return {
    number,
    currency,
    order: 'number-currency',
    dir: locale === 'ar' ? 'rtl' : 'ltr',
    text: `${isolated} ${currency}`,
    spoken,
  };
}
