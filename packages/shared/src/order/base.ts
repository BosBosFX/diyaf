import { assertHalalas, isHalalas, percentOf, type Halalas } from '../money';
import type { DiscountIssue } from './discounts';
import {
  OrderMathError,
  type DiscountSpec,
  type OrderLineDraft,
  type OrderMathErrorCode,
} from './types';

/*
 * Internal order math shared by discounts.ts, lines.ts and totals.ts (not exported from the
 * barrel; keeps those files free of import cycles).
 */

export function discountIssueImpl(spec: DiscountSpec, base: Halalas): DiscountIssue | null {
  assertHalalas(base, 'discount base');
  if (base < 0) throw new RangeError(`discount base must be >= 0, got ${base}`);
  if (spec.type === 'percent') {
    if (!Number.isSafeInteger(spec.value) || spec.value < 1 || spec.value > 10_000) {
      return 'percent_out_of_range';
    }
    // percentOf(base, ≤ 10000) ≤ base always: a percent can never exceed its base.
    return null;
  }
  if (!isHalalas(spec.value) || spec.value < 1) return 'amount_not_positive';
  if (spec.value > base) return 'exceeds_base';
  return null;
}

/** The discount amount, throwing `exceedsCode` when it would exceed its base. */
export function discountAmountOr(
  spec: DiscountSpec,
  base: Halalas,
  exceedsCode: OrderMathErrorCode,
): Halalas {
  const issue = discountIssueImpl(spec, base);
  if (issue === 'exceeds_base') throw new OrderMathError(exceedsCode);
  if (issue !== null) throw new OrderMathError(issue);
  return spec.type === 'percent' ? percentOf(base, spec.value) : spec.value;
}

/** computeLineBase (see lines.ts). */
export function lineBase(
  line: Pick<OrderLineDraft, 'qty' | 'unitPrice' | 'modifiers' | 'discountType' | 'discountValue'>,
): { modifiersUnitTotal: Halalas; gross: Halalas; lineDiscount: Halalas } {
  if (!Number.isSafeInteger(line.qty) || line.qty < 1) throw new OrderMathError('invalid_qty');
  assertHalalas(line.unitPrice, 'line unitPrice');
  if (line.unitPrice < 0) throw new RangeError('line unitPrice must be >= 0');
  let modifiersUnitTotal = 0;
  for (const m of line.modifiers) {
    assertHalalas(m.priceDelta, 'modifier priceDelta');
    if (m.priceDelta < 0) throw new RangeError('modifier priceDelta must be >= 0');
    if (!Number.isSafeInteger(m.qty) || m.qty < 1)
      throw new RangeError('modifier qty must be >= 1');
    modifiersUnitTotal += m.priceDelta * m.qty;
    assertHalalas(modifiersUnitTotal, 'modifiersUnitTotal');
  }
  const gross = (line.unitPrice + modifiersUnitTotal) * line.qty;
  assertHalalas(gross, 'line gross');
  let lineDiscount = 0;
  if (line.discountType !== null) {
    // A type without a value is invalid input: NaN fails the range checks with the right code.
    const value = line.discountValue ?? Number.NaN;
    lineDiscount = discountAmountOr(
      { type: line.discountType, value },
      gross,
      'line_discount_exceeds_gross',
    );
  }
  return { modifiersUnitTotal, gross, lineDiscount };
}
