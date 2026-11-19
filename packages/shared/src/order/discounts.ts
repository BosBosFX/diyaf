import { APPROVER_ROLES, type Role } from '../constants';
import { assertHalalas, type Halalas } from '../money';
import type { OrderDto } from '../schemas/sales';
import { discountAmountOr, discountIssueImpl, lineBase } from './base';
import type { DiscountSpec, OrderLineDraft } from './types';

/*
 * Discounts and manager approval (M2.2, owner: accounting-zatca-specialist).
 */

export type DiscountIssue =
  | 'percent_out_of_range' // percent value not an integer in 1..10000 bp
  | 'amount_not_positive' // amount value not an integer ≥ 1
  | 'exceeds_base'; // resulting discount > base (line gross, or the order base)

/**
 * Validates a discount against its base: a line discount's base is the line gross; the order
 * discount's base is orderDiscountBase(lines). null when valid.
 */
export function discountIssue(spec: DiscountSpec, base: Halalas): DiscountIssue | null {
  return discountIssueImpl(spec, base);
}

/**
 * The discount amount: percent → percentOf(base, value) (half-up); amount → value.
 * @throws OrderMathError when discountIssue(spec, base) ≠ null.
 * ('exceeds_base' is reported as code 'order_discount_exceeds_base'; line math uses
 * computeLineBase, which reports 'line_discount_exceeds_gross'.)
 */
export function discountAmount(spec: DiscountSpec, base: Halalas): Halalas {
  return discountAmountOr(spec, base, 'order_discount_exceeds_base');
}

/** The order-discount base: Σ (line gross − lineDiscount). */
export function orderDiscountBase(lines: readonly OrderLineDraft[]): Halalas {
  let sum = 0;
  for (const l of lines) {
    const { gross, lineDiscount } = lineBase(l);
    sum += gross - lineDiscount;
    assertHalalas(sum, 'order discount base');
  }
  return sum;
}

/**
 * Manager-approval rule. "% of the order" = ALL discounts (line + order) relative to the order
 * gross (before any discount):
 *   requires ⇔ grossTotal > 0 AND discountTotal × 10000 > discountApprovalBp × grossTotal
 * Strictly "above": exactly the threshold needs no approval. Integer math, no rounding.
 * discountApprovalBp = 0 → any discount needs approval; 10000 → never.
 * Example (threshold 1000 = 10 %): gross 4200, discount 420 → false; discount 421 → true.
 */
export function requiresManagerApproval(
  totals: Pick<OrderDto, 'grossTotal' | 'discountTotal'>,
  discountApprovalBp: number,
): boolean {
  assertHalalas(totals.grossTotal, 'grossTotal');
  assertHalalas(totals.discountTotal, 'discountTotal');
  if (!Number.isSafeInteger(discountApprovalBp) || discountApprovalBp < 0) {
    throw new RangeError(
      `discountApprovalBp must be a non-negative integer, got ${discountApprovalBp}`,
    );
  }
  if (totals.grossTotal <= 0) return false;
  // BigInt: discountTotal × 10000 can exceed 2^53 for very large orders.
  return (
    BigInt(totals.discountTotal) * 10000n > BigInt(discountApprovalBp) * BigInt(totals.grossTotal)
  );
}

/** Whether a role may approve (enter a manager PIN): owner, admin, manager. */
export function canApprove(role: Role): boolean {
  return (APPROVER_ROLES as readonly Role[]).includes(role);
}

/** Bidi marks that copy/paste from RTL text may carry. */
const BIDI_CONTROLS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;

/**
 * Parses a percent typed by a user into basis points: '10' → 1000, '12.5' → 1250, '0.25' → 25,
 * Arabic-Indic digits and '٫' accepted, an optional trailing '%'/'٪' ignored. At most 2 decimals.
 * null if invalid, ≤ 0 or > 100.
 */
export function parsePercentToBp(input: string): number | null {
  if (typeof input !== 'string') return null;
  const s = input
    .replace(BIDI_CONTROLS, '')
    .trim()
    .replace(/\s*[%٪]$/, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.');
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp >= 1 && bp <= 10_000 ? bp : null;
}
