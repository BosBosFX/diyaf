/**
 * Money primitives. All amounts are integer halalas (1 SAR = 100 halalas) held in a JS number
 * that must be a safe integer (|h| <= 2^53 - 1). Floats are never used for money arithmetic:
 * decimal strings are parsed digit by digit and every product that could leave the safe-integer
 * range is computed with BigInt.
 *
 * Rounding policy (project-wide): round half AWAY FROM ZERO ("half-up" on magnitudes), so that
 * f(-x) === -f(x). A refund line therefore mirrors its sale line to the halala.
 */

/** Integer halalas. Plain alias (not branded): validate at the edges with `isHalalas`/`assertHalalas`. */
export type Halalas = number;

// M6 display contract (§15.1): formatMoneyParts, SAUDI_RIYAL_SIGN, CURRENCY_TEXT, CURRENCY_SPOKEN.
export * from './display';
import { CURRENCY_TEXT } from './display';

export const HALALAS_PER_SAR = 100;

const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);

/** Converts -0 to 0 so that results never print as "-0.00" or fail `Object.is` checks. */
function noNegZero(n: number): number {
  return n === 0 ? 0 : n;
}

function bigToSafe(v: bigint, what: string): number {
  if (v > MAX_SAFE_BIG || v < -MAX_SAFE_BIG) {
    throw new RangeError(`${what} exceeds the safe integer range: ${v.toString()}`);
  }
  return noNegZero(Number(v));
}

/** Canonical decimal: optional '-', at least one integer digit, optional '.' + 1-2 digits. */
const CANONICAL_SAR = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** Builds halalas from already-validated digit strings, via BigInt (exact). */
function halalasFromParts(negative: boolean, intDigits: string, fracDigits: string): number {
  const magnitude = BigInt(intDigits) * 100n + BigInt(fracDigits.padEnd(2, '0'));
  return bigToSafe(negative ? -magnitude : magnitude, 'Amount in halalas');
}

/**
 * Converts a SAR amount to halalas without float multiplication: `sar(12.5)` → 1250,
 * `sar('7.05')` → 705, `sar(0.29)` → 29 (where `0.29 * 100` would give 28.999…).
 *
 * Accepted forms (strict, developer-facing; use `parseSarToHalalas` for user input):
 * - string: `-?digits(.d|.dd)?`, e.g. '12', '-3.5', '0.05'. No whitespace, '+', separators,
 *   exponent, leading '.', or trailing '.'.
 * - number: must be finite. It is converted with `String(n)` (the shortest round-trip form,
 *   which is what the literal in source code looked like), then parsed as a string. So
 *   `sar(1.005)` throws (3 decimals), `sar(0.1 + 0.2)` throws ('0.30000000000000004'), and
 *   anything rendered in exponent form (1e21, 1e-7) throws.
 *
 * Negative amounts are allowed (refunds, adjustments). Returns 0 rather than -0.
 * @throws RangeError on NaN/Infinity, more than 2 decimals, malformed input, or a result outside
 * the safe-integer range.
 */
export function sar(amount: number | string): Halalas {
  let text: string;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) throw new RangeError(`sar(): not a finite number: ${amount}`);
    text = String(amount);
  } else if (typeof amount === 'string') {
    text = amount;
  } else {
    throw new RangeError(`sar(): expected number or string, got ${typeof amount}`);
  }
  const m = CANONICAL_SAR.exec(text);
  if (!m) {
    throw new RangeError(
      `sar(): invalid amount '${text}' (expected up to 2 decimals, no exponent or separators)`,
    );
  }
  return halalasFromParts(m[1] === '-', m[2] ?? '0', m[3] ?? '');
}

/** True when `v` is a safe integer (a valid halalas amount, any sign). */
export function isHalalas(v: unknown): v is Halalas {
  return Number.isSafeInteger(v);
}

/** @throws RangeError unless `v` is a safe integer. `label` names the field in the message. */
export function assertHalalas(v: number, label = 'amount'): asserts v is Halalas {
  if (!Number.isSafeInteger(v)) {
    throw new RangeError(`${label} must be a safe integer number of halalas, got ${String(v)}`);
  }
}

export type FormatHalalasOptions = {
  locale?: 'ar' | 'en';
  currency?: boolean;
  digits?: 'latn' | 'arab';
};

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ARABIC_THOUSANDS_SEP = '٬'; // ٬
const ARABIC_DECIMAL_SEP = '٫'; // ٫

function groupThousands(intDigits: string, sep: string): string {
  let out = '';
  for (let i = 0; i < intDigits.length; i++) {
    if (i > 0 && (intDigits.length - i) % 3 === 0) out += sep;
    out += intDigits[i];
  }
  return out;
}

/**
 * Formats halalas as a SAR amount with exactly 2 decimals and thousands grouping.
 * Defaults: `{ locale: 'ar', currency: false, digits: 'latn' }`. Deterministic (no Intl).
 *
 * - `digits: 'latn'` → '1,250.00'. `digits: 'arab'` → '١٬٢٥٠٫٠٠' (Arabic-Indic digits with the
 *   Arabic thousands '٬' U+066C and decimal '٫' U+066B separators, matching CLDR ar-SA).
 * - `currency: true` → ar: '1,250.00 ر.س', en: '1,250.00 SAR' (M6, #129: number first in both;
 *   was 'SAR 1,250.00'). Screens use formatMoneyParts (display.ts), not this option.
 * - Negatives get a leading ASCII '-' on the whole string: '-1,250.00 ر.س', '-1,250.00 SAR'.
 *   No bidi control characters are inserted; RTL UIs should render amounts inside an LTR
 *   isolate (e.g. `<bdi dir="ltr">`) so the sign is not visually moved to the end.
 * @throws RangeError if `h` is not a safe integer.
 */
export function formatHalalas(h: Halalas, opts: FormatHalalasOptions = {}): string {
  assertHalalas(h, 'formatHalalas amount');
  const { locale = 'ar', currency = false, digits = 'latn' } = opts;
  const negative = h < 0;
  const abs = Math.abs(h);
  const fraction = abs % 100;
  const whole = (abs - fraction) / 100; // exact: abs - fraction is a multiple of 100
  const thousandsSep = digits === 'arab' ? ARABIC_THOUSANDS_SEP : ',';
  const decimalSep = digits === 'arab' ? ARABIC_DECIMAL_SEP : '.';
  let num = `${groupThousands(String(whole), thousandsSep)}${decimalSep}${String(fraction).padStart(2, '0')}`;
  if (digits === 'arab') {
    num = num.replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[Number(d)] ?? d);
  }
  let out = num;
  if (currency) out = `${num} ${CURRENCY_TEXT[locale === 'en' ? 'en' : 'ar']}`;
  return negative ? `-${out}` : out;
}

/** Bidi marks that copy/paste from RTL text may carry: LRM, RLM, ALM, isolates and embeddings. */
const BIDI_CONTROLS = /[‎‏؜‪-‮⁦-⁩]/g;
const USER_SAR_PLAIN = /^(\d+)(?:\.(\d{1,2}))?$/;
const USER_SAR_GROUPED = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/;

/**
 * Lenient parser for amounts typed by a user. Returns halalas, or `null` if the input is invalid.
 *
 * Accepts: '12', '12.5', '12.50', '1,250.00', Arabic-Indic digits (٠-٩) and Persian digits (۰-۹),
 * the Arabic decimal separator '٫' and thousands separator '٬'. Surrounding whitespace and bidi
 * marks are ignored.
 *
 * Rejects (null): empty input, more than 2 decimals, negatives, '+', exponents, leading or
 * trailing '.', and thousands separators that are not in groups of exactly 3 digits. The last rule
 * is deliberate: '12,50' (a European decimal comma) is rejected instead of being read as 1,250 SAR.
 * Also null when the result would exceed the safe-integer range.
 */
export function parseSarToHalalas(input: string): Halalas | null {
  if (typeof input !== 'string') return null;
  const normalized = input
    .replace(BIDI_CONTROLS, '')
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
  const m = USER_SAR_PLAIN.exec(normalized) ?? USER_SAR_GROUPED.exec(normalized);
  if (!m) return null;
  try {
    return halalasFromParts(false, (m[1] ?? '0').replace(/,/g, ''), m[2] ?? '');
  } catch {
    return null;
  }
}

function assertSafeInt(v: number, label: string): void {
  if (!Number.isSafeInteger(v)) {
    throw new RangeError(`${label} must be a safe integer, got ${String(v)}`);
  }
}

/** BigInt core: round(n / d) half away from zero, d > 0. */
function bigRoundHalfUpDiv(n: bigint, d: bigint): bigint {
  const negative = n < 0n;
  const a = negative ? -n : n;
  let q = a / d;
  const r = a % d;
  if (r * 2n >= d) q += 1n;
  return negative ? -q : q;
}

/**
 * Integer division rounded half away from zero: 15/10 → 2, 14/10 → 1, -15/10 → -2, -14/10 → -1.
 * Exact for every safe-integer input (no float division is used for the rounding decision).
 * @throws RangeError if either argument is not a safe integer or `denominator <= 0`.
 */
export function roundHalfUpDiv(numerator: number, denominator: number): number {
  assertSafeInt(numerator, 'roundHalfUpDiv numerator');
  assertSafeInt(denominator, 'roundHalfUpDiv denominator');
  if (denominator <= 0) {
    throw new RangeError(`roundHalfUpDiv denominator must be > 0, got ${denominator}`);
  }
  const a = Math.abs(numerator);
  const r = a % denominator;
  let q = (a - r) / denominator; // exact: a - r is a multiple of denominator
  if (r >= denominator - r) q += 1; // r*2 >= d without overflow
  return noNegZero(numerator < 0 ? -q : q);
}

/**
 * round_half_away_from_zero(a * b / d) for safe integers, exact even when a * b is beyond 2^53
 * (falls back to BigInt). Used by `percentOf`, `splitVatInclusive` and `vatOnNet`; exported as an
 * addition to the §6 contract for later order math (e.g. per-line percent discounts).
 * @throws RangeError if any input is not a safe integer, d <= 0, or the result is unsafe.
 */
export function mulDivRoundHalfUp(a: number, b: number, d: number): number {
  assertSafeInt(a, 'mulDiv a');
  assertSafeInt(b, 'mulDiv b');
  assertSafeInt(d, 'mulDiv d');
  if (d <= 0) throw new RangeError(`mulDiv denominator must be > 0, got ${d}`);
  const product = a * b;
  if (Number.isSafeInteger(product)) return roundHalfUpDiv(product, d);
  return bigToSafe(bigRoundHalfUpDiv(BigInt(a) * BigInt(b), BigInt(d)), 'mulDiv result');
}

function assertRateBp(rateBp: number, label: string): void {
  if (!Number.isSafeInteger(rateBp) || rateBp < 0) {
    throw new RangeError(`${label} must be a non-negative integer of basis points, got ${rateBp}`);
  }
}

/**
 * `amount × rateBp / 10000`, rounded half away from zero. 1 bp = 0.01 %, so 1500 = 15 %,
 * 10000 = 100 %. Example: percentOf(1999, 1000) = 199.9 → 200. Exact for any safe `amount`.
 * @throws RangeError if `amount` is not a safe integer, `rateBp` is negative or non-integer, or
 * the result is unsafe.
 */
export function percentOf(amount: Halalas, rateBp: number): Halalas {
  assertHalalas(amount, 'percentOf amount');
  assertRateBp(rateBp, 'percentOf rateBp');
  return mulDivRoundHalfUp(amount, rateBp, 10000);
}

/**
 * Splits `total` across `weights` proportionally using the largest-remainder (Hamilton) method.
 *
 * - Σ result === total exactly, always.
 * - Each share is floor(|total|·w/W) plus at most 1 halala; the extra halalas go to the largest
 *   fractional remainders, ties broken by LOWER index.
 * - A zero weight receives 0 (unless all weights are zero).
 * - If 0 <= |total| <= Σweights, no share exceeds its weight (safe for discount allocation).
 * - All weights zero → equal split; the remainder goes to the lowest indices first.
 * - Negative `total` (refunds) is allocated on its magnitude and negated, so
 *   allocate(-t, w) === allocate(t, w).map(x => -x).
 * - Empty `weights`: returns [] when total is 0.
 * Products are computed with BigInt, so any safe inputs are exact.
 * @throws RangeError if `total` or a weight is not a safe integer, a weight is negative, or
 * `weights` is empty while total != 0.
 */
export function allocateProportionally(total: Halalas, weights: Halalas[]): Halalas[] {
  assertHalalas(total, 'allocateProportionally total');
  weights.forEach((w, i) => {
    assertHalalas(w, `allocateProportionally weights[${i}]`);
    if (w < 0) throw new RangeError(`allocateProportionally weights[${i}] must be >= 0, got ${w}`);
  });
  const n = weights.length;
  if (n === 0) {
    if (total === 0) return [];
    throw new RangeError('allocateProportionally: cannot allocate a non-zero total to no weights');
  }
  const sign = total < 0 ? -1 : 1;
  const amount = BigInt(Math.abs(total));
  const sumW = weights.reduce((s, w) => s + BigInt(w), 0n);

  const shares: bigint[] = new Array<bigint>(n);
  const remainders: bigint[] = new Array<bigint>(n);
  if (sumW === 0n) {
    const each = amount / BigInt(n);
    const extra = amount % BigInt(n);
    for (let i = 0; i < n; i++) {
      shares[i] = each;
      remainders[i] = BigInt(i) < extra ? 1n : 0n;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const p = amount * BigInt(weights[i] ?? 0);
      shares[i] = p / sumW;
      remainders[i] = p % sumW;
    }
  }

  let leftover = amount - shares.reduce((s, x) => s + x, 0n);
  if (leftover > 0n) {
    const order = [...Array(n).keys()].sort((a, b) => {
      const ra = remainders[a] ?? 0n;
      const rb = remainders[b] ?? 0n;
      if (ra !== rb) return ra > rb ? -1 : 1;
      return a - b;
    });
    for (const i of order) {
      if (leftover === 0n) break;
      shares[i] = (shares[i] ?? 0n) + 1n;
      leftover -= 1n;
    }
  }
  return shares.map((s) => noNegZero(sign * Number(s)));
}
