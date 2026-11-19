import { describe, expect, it } from 'vitest';
import { ROLES } from '../constants';
import { line } from '../internal/fixtures';
import {
  canApprove,
  discountAmount,
  discountIssue,
  orderDiscountBase,
  parsePercentToBp,
  requiresManagerApproval,
} from './discounts';
import { OrderMathError } from './types';

describe('discountIssue / discountAmount', () => {
  it.each([
    [{ type: 'percent', value: 1 }, 1000, null, 0], // 0.01 % of 10.00 = 0.1 → 0
    [{ type: 'percent', value: 50 }, 1000, null, 5], // 0.5 % of 10.00 = 5
    [{ type: 'percent', value: 1000 }, 1999, null, 200], // 199.9 → 200 (half-up)
    [{ type: 'percent', value: 500 }, 10, null, 1], // 0.5 → 1 (half-up)
    [{ type: 'percent', value: 10000 }, 4200, null, 4200],
    [{ type: 'amount', value: 4200 }, 4200, null, 4200],
    [{ type: 'amount', value: 1 }, 1, null, 1],
  ] as const)('%j on base %i → ok, %i', (spec, base, issue, amount) => {
    expect(discountIssue(spec, base)).toBe(issue);
    expect(discountAmount(spec, base)).toBe(amount);
  });

  it.each([
    [{ type: 'percent', value: 0 }, 100, 'percent_out_of_range'],
    [{ type: 'percent', value: 10001 }, 100, 'percent_out_of_range'],
    [{ type: 'percent', value: 10.5 }, 100, 'percent_out_of_range'],
    [{ type: 'amount', value: 0 }, 100, 'amount_not_positive'],
    [{ type: 'amount', value: -5 }, 100, 'amount_not_positive'],
    [{ type: 'amount', value: 1.5 }, 100, 'amount_not_positive'],
    [{ type: 'amount', value: 101 }, 100, 'exceeds_base'],
    [{ type: 'amount', value: 1 }, 0, 'exceeds_base'],
  ] as const)('%j on base %i → %s', (spec, base, issue) => {
    expect(discountIssue(spec, base)).toBe(issue);
    expect(() => discountAmount(spec, base)).toThrow(OrderMathError);
  });

  it('a percent discount on a zero base is valid and 0', () => {
    expect(discountIssue({ type: 'percent', value: 5000 }, 0)).toBeNull();
    expect(discountAmount({ type: 'percent', value: 5000 }, 0)).toBe(0);
  });

  it('orderDiscountBase = Σ (gross − lineDiscount)', () => {
    const lines = [
      line({ lineNo: 1, unitPrice: 1000, qty: 2, discount: { type: 'amount', value: 300 } }),
      line({ lineNo: 2, unitPrice: 500, modifiers: [100] }),
    ];
    expect(orderDiscountBase(lines)).toBe(2000 - 300 + 600);
    expect(orderDiscountBase([])).toBe(0);
  });
});

describe('requiresManagerApproval (§5.4.6: all discounts vs order gross, strictly above)', () => {
  it.each([
    [4200, 420, 1000, false], // exactly 10 %
    [4200, 421, 1000, true],
    [4200, 0, 1000, false],
    [0, 0, 1000, false], // empty / free order
    [100, 1, 0, true], // threshold 0: any discount
    [100, 0, 0, false],
    [100, 100, 10000, false], // threshold 100 %: never
    [3, 1, 3333, true], // 33.33.. % > 33.33 %
    [3, 1, 3334, false],
  ])('gross %i, discount %i, threshold %i bp → %s', (grossTotal, discountTotal, bp, expected) => {
    expect(requiresManagerApproval({ grossTotal, discountTotal }, bp)).toBe(expected);
  });

  it('is exact for very large orders (no float overflow)', () => {
    const gross = 9_000_000_000_000_000 / 10; // 9e14 halalas
    expect(requiresManagerApproval({ grossTotal: gross, discountTotal: gross / 10 }, 1000)).toBe(
      false,
    );
    expect(
      requiresManagerApproval({ grossTotal: gross, discountTotal: gross / 10 + 1 }, 1000),
    ).toBe(true);
  });

  it('rejects an invalid threshold', () => {
    expect(() => requiresManagerApproval({ grossTotal: 1, discountTotal: 0 }, -1)).toThrow(
      RangeError,
    );
  });
});

describe('canApprove', () => {
  it('owner, admin and manager only', () => {
    expect(ROLES.filter(canApprove)).toEqual(['owner', 'admin', 'manager']);
  });
});

describe('parsePercentToBp', () => {
  it.each([
    ['10', 1000],
    ['12.5', 1250],
    ['0.25', 25],
    ['0.01', 1],
    ['100', 10000],
    ['100.00', 10000],
    [' 15 % ', 1500],
    ['15%', 1500],
    ['١٢٫٥', 1250],
    ['١٠٪', 1000],
    ['۱۵', 1500], // Persian digits
  ])('%j → %i', (input, bp) => expect(parsePercentToBp(input)).toBe(bp));

  it.each(['', '0', '0.00', '100.01', '101', '12.345', '-5', '1e2', 'abc', '.5', '5.', '1,5', '%'])(
    '%j → null',
    (input) => expect(parsePercentToBp(input)).toBeNull(),
  );
});
