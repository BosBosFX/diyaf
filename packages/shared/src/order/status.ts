import { ACTIVE_ORDER_STATUSES, type OrderStatus } from '../constants';

/*
 * Order status machine (ARCHITECTURE §5.4). Contract data, not a stub.
 * All transitions happen on the device that created the order (order.deviceId).
 *
 *   (new) ──► open | held | billed        first persist of a cart draft
 *   open    ──► held | billed | paid | cancelled
 *   held    ──► open | cancelled          resume / cancel (a held order is read-only)
 *   billed  ──► open | paid | cancelled   reopen to edit / pay / cancel
 *   paid    ──► refunded                  full refund, manager PIN
 *   cancelled, refunded: terminal
 *
 * Lines can be edited only while status = 'open'.
 */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  open: ['held', 'billed', 'paid', 'cancelled'],
  held: ['open', 'cancelled'],
  billed: ['open', 'paid', 'cancelled'],
  paid: ['refunded'],
  cancelled: [],
  refunded: [],
};

/** Statuses a brand-new order may be created with (the first saveOrder/holdOrder/billOrder). */
export const INITIAL_ORDER_STATUSES = [
  'open',
  'held',
  'billed',
] as const satisfies readonly OrderStatus[];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

/** open|held|billed: occupies its table, listed as an open order, blocks shift close. */
export function isActiveOrderStatus(status: OrderStatus): boolean {
  return (ACTIVE_ORDER_STATUSES as readonly OrderStatus[]).includes(status);
}

/** Lines, header and discounts may change only in 'open'. */
export function isOrderEditable(status: OrderStatus): boolean {
  return status === 'open';
}
