import type { DiscountType } from '../constants';
import type { Halalas } from '../money';
import type { OrderDto, OrderLineDto, OrderLineModifierDto } from '../schemas/sales';

/*
 * Order domain types (M2.2). The POS cart keeps DRAFTS (inputs only); shared code computes every
 * money field. Nothing outside packages/shared/src/order computes a total, share, VAT or change.
 */

/** Order fields computed by recomputeOrder. */
export type OrderComputedField = 'grossTotal' | 'discountTotal' | 'total' | 'vatTotal' | 'netTotal';
/** Line fields computed by recomputeOrder. */
export type LineComputedField =
  'modifiersUnitTotal' | 'gross' | 'lineDiscount' | 'orderDiscountShare' | 'total' | 'vat' | 'net';

/** An order without its computed totals (input of recomputeOrder). */
export type OrderBase = Omit<OrderDto, OrderComputedField>;

/**
 * A line as the cart holds it: identity, snapshot, qty, discount input, kitchen fields and its
 * modifiers. orderId/branchId are filled from the order by recomputeOrder.
 */
export type OrderLineDraft = Omit<OrderLineDto, LineComputedField | 'orderId' | 'branchId'> & {
  modifiers: OrderLineModifierDto[];
};

/** The order fields the cart edits (everything else is set by the sales repo). */
export type OrderHeaderDraft = Pick<
  OrderDto,
  | 'type'
  | 'tableId'
  | 'guests'
  | 'customerName'
  | 'customerPhone'
  | 'note'
  | 'discountType'
  | 'discountValue'
  | 'discountReason'
  | 'discountApprovedBy'
>;

/** A discount input: percent → value in bp (1..10000); amount → value in halalas (≥ 1). */
export type DiscountSpec = { type: DiscountType; value: number };

/** Computed money fields of one line. Invariants: see orderLineDtoSchema. */
export type LineAmounts = {
  modifiersUnitTotal: Halalas;
  gross: Halalas;
  lineDiscount: Halalas;
  orderDiscountShare: Halalas;
  total: Halalas;
  vatRateBp: number;
  net: Halalas;
  vat: Halalas;
};

/** Result of computeOrderTotals. `lines[i]` belongs to input line i. */
export type OrderTotals = {
  lines: LineAmounts[];
  grossTotal: Halalas;
  /** Σ lineDiscount. */
  lineDiscountTotal: Halalas;
  /** The order-level discount amount (= Σ orderDiscountShare). */
  orderDiscountAmount: Halalas;
  /** lineDiscountTotal + orderDiscountAmount. */
  discountTotal: Halalas;
  netTotal: Halalas;
  vatTotal: Halalas;
  /** Payable, VAT-inclusive. */
  total: Halalas;
  /** The VAT rate when every line has the same one (receipt label '15%'), else null. */
  uniformVatRateBp: number | null;
};

export type OrderMathErrorCode =
  | 'percent_out_of_range'
  | 'amount_not_positive'
  | 'line_discount_exceeds_gross'
  | 'order_discount_exceeds_base'
  | 'invalid_modifiers'
  | 'invalid_qty'
  | 'empty_order';

/** Thrown by order math on invalid input. The UI maps `code` to i18n `pos.errors.<code>`. */
export class OrderMathError extends Error {
  readonly code: OrderMathErrorCode;
  constructor(code: OrderMathErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'OrderMathError';
    this.code = code;
  }
}
