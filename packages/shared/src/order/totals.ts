import { allocateProportionally, assertHalalas } from '../money';
import type { OrderAggregate, OrderLineWithModifiers } from '../schemas/sales';
import { splitVatInclusive } from '../vat';
import { discountAmountOr, lineBase } from './base';
import {
  OrderMathError,
  type LineAmounts,
  type LineComputedField,
  type OrderBase,
  type OrderComputedField,
  type OrderHeaderDraft,
  type OrderLineDraft,
  type OrderTotals,
} from './types';

/*
 * Order totals (M2.2, owner: accounting-zatca-specialist). THE algorithm (ARCHITECTURE §5.4):
 *  1. Per line: computeLineBase → modifiersUnitTotal, gross, lineDiscount.
 *     base_i = gross_i − lineDiscount_i.
 *  2. Order discount on B = Σ base_i: percent → percentOf(B, bp); amount → value.
 *     Must be ≤ B (else OrderMathError('order_discount_exceeds_base')).
 *  3. shares = allocateProportionally(orderDiscount, [base_i]) (largest remainder, ties → lower
 *     index; input order = ascending lineNo).
 *  4. total_i = base_i − share_i; { net_i, vat_i } = splitVatInclusive(total_i, vatRateBp_i)
 *     (per line, half-up).
 *  5. Order sums: gross, discount (Σ lineDiscount + Σ share), net, vat, total — never re-derived
 *     from the order total.
 * Every result satisfies orderAggregateSchema (total = net + vat at line and order level).
 *
 * Rounding notes (documented policy):
 *  - A percent order discount is rounded ONCE on the order base (half-up), then split exactly by
 *    largest remainder, so Σ shares = the discount with no drift. Each share ≤ its line base.
 *  - VAT is extracted per line from the line's discounted total and rounded half-up; the order VAT
 *    is Σ line VAT. It can differ from round(total × 15/115) by up to ⌊n/2⌋ halalas for n lines
 *    (each line contributes < ±0.5). Example: ten 0.04 SAR lines → line VAT 1 each (0.52) = 0.10
 *    total, while VAT on the 0.40 total would be 0.05. On real menu prices the gap is 0–1 halala.
 */

const ZERO_TOTALS: Omit<OrderTotals, 'lines'> = {
  grossTotal: 0,
  lineDiscountTotal: 0,
  orderDiscountAmount: 0,
  discountTotal: 0,
  netTotal: 0,
  vatTotal: 0,
  total: 0,
  uniformVatRateBp: null,
};

/**
 * Live totals for the cart (and the core of recomputeOrder). Lines are processed in ascending
 * lineNo; `result.lines[i]` corresponds to `lines[i]` as given.
 * Empty `lines` → all zeros (the cart can render an empty order).
 * @throws OrderMathError on an invalid line or order discount.
 */
export function computeOrderTotals(
  orderDiscount: Pick<OrderHeaderDraft, 'discountType' | 'discountValue'>,
  lines: readonly OrderLineDraft[],
): OrderTotals {
  if (lines.length === 0) return { ...ZERO_TOTALS, lines: [] };

  // Processing order: ascending lineNo (stable for equal lineNo, which the schemas reject anyway).
  const order = lines
    .map((_, i) => i)
    .sort((a, b) => (lines[a]?.lineNo ?? 0) - (lines[b]?.lineNo ?? 0));
  const bases = lines.map((l) => lineBase(l));
  const lineBases = bases.map((b) => b.gross - b.lineDiscount);
  const B = lineBases.reduce((s, x) => s + x, 0);
  assertHalalas(B, 'order discount base');

  let orderDiscountAmount = 0;
  if (orderDiscount.discountType !== null) {
    const value = orderDiscount.discountValue ?? Number.NaN;
    orderDiscountAmount = discountAmountOr(
      { type: orderDiscount.discountType, value },
      B,
      'order_discount_exceeds_base',
    );
  }
  const sortedShares = allocateProportionally(
    orderDiscountAmount,
    order.map((i) => lineBases[i] ?? 0),
  );
  const shares = new Array<number>(lines.length).fill(0);
  order.forEach((i, k) => {
    shares[i] = sortedShares[k] ?? 0;
  });

  const result: OrderTotals = { ...ZERO_TOTALS, lines: [] };
  let firstRate: number | null = null;
  let uniform = true;
  lines.forEach((l, i) => {
    const b = bases[i] ?? { modifiersUnitTotal: 0, gross: 0, lineDiscount: 0 };
    const share = shares[i] ?? 0;
    const total = b.gross - b.lineDiscount - share;
    const split = splitVatInclusive(total, l.vatRateBp);
    const amounts: LineAmounts = {
      modifiersUnitTotal: b.modifiersUnitTotal,
      gross: b.gross,
      lineDiscount: b.lineDiscount,
      orderDiscountShare: share,
      total,
      vatRateBp: l.vatRateBp,
      net: split.net,
      vat: split.vat,
    };
    result.lines.push(amounts);
    result.grossTotal += b.gross;
    result.lineDiscountTotal += b.lineDiscount;
    result.orderDiscountAmount += share;
    result.netTotal += split.net;
    result.vatTotal += split.vat;
    result.total += total;
    if (firstRate === null) firstRate = l.vatRateBp;
    else if (firstRate !== l.vatRateBp) uniform = false;
  });
  result.discountTotal = result.lineDiscountTotal + result.orderDiscountAmount;
  result.uniformVatRateBp = uniform ? firstRate : null;
  for (const k of ['grossTotal', 'discountTotal', 'netTotal', 'vatTotal', 'total'] as const) {
    assertHalalas(result[k], k);
  }
  return result;
}

/**
 * Fills every computed field: line modifiersUnitTotal/gross/lineDiscount/orderDiscountShare/
 * total/vat/net (+ orderId/branchId from `order`) and the order's five totals. Lines are returned
 * sorted by lineNo. Does not touch status, version or timestamps.
 * @throws OrderMathError('empty_order') for no lines, or any computeOrderTotals error.
 */
export function recomputeOrder(order: OrderBase, lines: readonly OrderLineDraft[]): OrderAggregate {
  if (lines.length === 0) throw new OrderMathError('empty_order');
  const t = computeOrderTotals(order, lines);
  const out: OrderLineWithModifiers[] = lines.map((l, i) => {
    const a = t.lines[i];
    if (!a) throw new Error('computeOrderTotals returned fewer lines than given');
    return {
      ...l,
      orderId: order.id,
      branchId: order.branchId,
      modifiersUnitTotal: a.modifiersUnitTotal,
      gross: a.gross,
      lineDiscount: a.lineDiscount,
      orderDiscountShare: a.orderDiscountShare,
      total: a.total,
      vatRateBp: a.vatRateBp,
      vat: a.vat,
      net: a.net,
    };
  });
  out.sort((a, b) => a.lineNo - b.lineNo);
  return {
    order: {
      ...order,
      grossTotal: t.grossTotal,
      discountTotal: t.discountTotal,
      total: t.total,
      vatTotal: t.vatTotal,
      netTotal: t.netTotal,
    },
    lines: out,
  };
}

/** Inverse of recomputeOrder: strips computed fields (for loading a persisted order into the cart). */
export function toOrderDraft(aggregate: OrderAggregate): {
  order: OrderBase;
  lines: OrderLineDraft[];
} {
  const {
    grossTotal: _g,
    discountTotal: _d,
    total: _t,
    vatTotal: _v,
    netTotal: _n,
    ...order
  } = aggregate.order;
  const lines = aggregate.lines.map((line) => {
    const {
      modifiersUnitTotal: _m,
      gross: _lg,
      lineDiscount: _ld,
      orderDiscountShare: _s,
      total: _lt,
      vat: _lv,
      net: _ln,
      orderId: _oid,
      branchId: _bid,
      ...draft
    } = line;
    return { ...draft, modifiers: line.modifiers.map((m) => ({ ...m })) };
  });
  return { order, lines };
}

export type OrderAggregateIssue = { path: (string | number)[]; code: string };

const ORDER_FIELDS: readonly OrderComputedField[] = [
  'grossTotal',
  'discountTotal',
  'total',
  'vatTotal',
  'netTotal',
];
const LINE_FIELDS: readonly LineComputedField[] = [
  'modifiersUnitTotal',
  'gross',
  'lineDiscount',
  'orderDiscountShare',
  'total',
  'vat',
  'net',
];

/**
 * Server-side integrity check (push: order.upsert and order.settle → rejected TOTALS_MISMATCH):
 * recomputes the aggregate from its inputs (toOrderDraft → recomputeOrder) and lists every
 * computed field that differs, e.g. { path: ['lines', 2, 'vat'], code: 'mismatch' }. Also
 * reports OrderMathError codes as { path: [], code }. [] when consistent.
 * Paths index `aggregate.lines` as given (lines are matched by id, any order).
 * Non-OrderMathError failures (e.g. a non-integer amount) are reported as code 'invalid_input'.
 */
export function orderAggregateIssues(aggregate: OrderAggregate): OrderAggregateIssue[] {
  let recomputed: OrderAggregate;
  try {
    const draft = toOrderDraft(aggregate);
    recomputed = recomputeOrder(draft.order, draft.lines);
  } catch (e) {
    if (e instanceof OrderMathError) return [{ path: [], code: e.code }];
    return [{ path: [], code: 'invalid_input' }];
  }
  const issues: OrderAggregateIssue[] = [];
  for (const f of ORDER_FIELDS) {
    if (aggregate.order[f] !== recomputed.order[f])
      issues.push({ path: ['order', f], code: 'mismatch' });
  }
  const byId = new Map(recomputed.lines.map((l) => [l.id, l]));
  aggregate.lines.forEach((l, i) => {
    const r = byId.get(l.id);
    if (!r) {
      issues.push({ path: ['lines', i], code: 'mismatch' });
      return;
    }
    for (const f of LINE_FIELDS) {
      if (l[f] !== r[f]) issues.push({ path: ['lines', i, f], code: 'mismatch' });
    }
  });
  return issues;
}
