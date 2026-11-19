import type { PaymentMethod } from '../constants';
import { assertHalalas, isHalalas, type Halalas } from '../money';
import { MAX_ORDER_PAYMENTS, type PaymentDto } from '../schemas/sales';

/*
 * Split payments, change and refunds (M2.2, owner: accounting-zatca-specialist).
 * Rules: Σ payment amounts = order total exactly; at most ONE cash payment; change only from
 * cash; a card amount can never exceed what is still due; total 0 → no payments.
 */

/**
 * What the cashier entered on the payment screen, in entry order.
 * card: `amount` = the amount charged on the card. cash: `amount` = the cash handed over (tendered).
 */
export type TenderInput = { method: PaymentMethod; amount: Halalas; reference?: string | null };

/** A payment ready to become a PaymentDto (the repo adds ids, shift, invoice, user, dates). */
export type PlannedPayment = {
  method: PaymentMethod;
  /** Applied to the order (> 0). */
  amount: Halalas;
  /** Cash only: tendered = amount + changeGiven. null for card. */
  tendered: Halalas | null;
  changeGiven: Halalas | null;
  /** Card only (trimmed, '' → null). */
  reference: string | null;
};

export type PaymentPlanIssue =
  | 'amount_not_positive' // a tender ≤ 0 or not an integer
  | 'multiple_cash' // more than one cash tender
  | 'card_exceeds_due' // a card tender is larger than what is due at that point
  | 'nothing_due' // a tender was added when nothing is due
  | 'too_many_payments'; // > MAX_ORDER_PAYMENTS

export type PaymentPlan = {
  payments: PlannedPayment[];
  /** Σ payments[].amount. */
  applied: Halalas;
  /** total − applied (≥ 0). */
  remaining: Halalas;
  /** Cash change to hand back (0 when no cash). */
  change: Halalas;
  /** remaining = 0 and no issues → the Pay button is enabled. */
  complete: boolean;
  issues: PaymentPlanIssue[];
};

/**
 * Plans a (split) settlement. Algorithm: card tenders are applied first in entry order (each must
 * be ≤ the amount still due); then the single cash tender applies min(tendered, due) and the rest
 * is change. Payments are returned cards first, then cash. total = 0 with no tenders → complete
 * with payments []. Invalid tenders are reported in `issues` and skipped (never thrown).
 * Example: total 3780, tenders [card 2000, cash 2000] → card 2000; cash amount 1780,
 * tendered 2000, change 220; remaining 0; complete.
 */
export function planPayments(total: Halalas, tenders: readonly TenderInput[]): PaymentPlan {
  assertHalalas(total, 'planPayments total');
  if (total < 0) throw new RangeError(`planPayments total must be >= 0, got ${total}`);
  const issues = new Set<PaymentPlanIssue>();
  if (tenders.length > MAX_ORDER_PAYMENTS) issues.add('too_many_payments');
  const valid = (t: TenderInput) => isHalalas(t.amount) && t.amount > 0;

  let due = total;
  const cards: PlannedPayment[] = [];
  for (const t of tenders) {
    if (t.method !== 'card') continue;
    if (!valid(t)) {
      issues.add('amount_not_positive');
    } else if (due === 0) {
      issues.add('nothing_due');
    } else if (t.amount > due) {
      issues.add('card_exceeds_due');
    } else {
      const ref = typeof t.reference === 'string' ? t.reference.trim() : '';
      cards.push({
        method: 'card',
        amount: t.amount,
        tendered: null,
        changeGiven: null,
        reference: ref === '' ? null : ref,
      });
      due -= t.amount;
    }
  }

  let cash: PlannedPayment | null = null;
  let cashSeen = false;
  for (const t of tenders) {
    if (t.method !== 'cash') continue;
    if (cashSeen) {
      issues.add('multiple_cash');
      continue;
    }
    cashSeen = true;
    if (!valid(t)) {
      issues.add('amount_not_positive');
    } else if (due === 0) {
      issues.add('nothing_due');
    } else {
      const applied = Math.min(t.amount, due);
      cash = {
        method: 'cash',
        amount: applied,
        tendered: t.amount,
        changeGiven: t.amount - applied,
        reference: null,
      };
      due -= applied;
    }
  }

  const payments = cash ? [...cards, cash] : cards;
  const applied = total - due;
  return {
    payments,
    applied,
    remaining: due,
    change: cash?.changeGiven ?? 0,
    complete: due === 0 && issues.size === 0,
    issues: [...issues],
  };
}

/** tendered − due. @throws RangeError when tendered < due or inputs are not halalas. */
export function cashChange(due: Halalas, tendered: Halalas): Halalas {
  assertHalalas(due, 'cashChange due');
  assertHalalas(tendered, 'cashChange tendered');
  if (due < 0) throw new RangeError(`cashChange due must be >= 0, got ${due}`);
  if (tendered < due) throw new RangeError(`tendered ${tendered} is less than due ${due}`);
  return tendered - due;
}

/**
 * Quick-cash buttons for an amount due: due itself, then the smallest multiple ≥ due of 5, 10,
 * 50, 100 and 500 SAR; distinct, ascending, at most 5 values.
 * due 3780 → [3780, 4000, 5000, 10000, 50000]. due 0 → [].
 */
export function suggestCashTenders(due: Halalas): Halalas[] {
  assertHalalas(due, 'suggestCashTenders due');
  if (due <= 0) return [];
  const out = new Set<Halalas>([due]);
  for (const sarStep of [5, 10, 50, 100, 500]) {
    const step = sarStep * 100;
    out.add(due + ((step - (due % step)) % step)); // smallest multiple of step ≥ due (exact)
  }
  return [...out].sort((a, b) => a - b).slice(0, 5);
}

/**
 * Refund payments for a FULL refund: one per original payment of kind 'payment', same method
 * and amount (cash refunds the applied amount, not the tendered cash), in the original order.
 * Σ result = Σ original amounts = the invoice total.
 */
export function planRefundPayments(
  originals: ReadonlyArray<Pick<PaymentDto, 'kind' | 'method' | 'amount'>>,
): Array<{ method: PaymentMethod; amount: Halalas }> {
  return originals
    .filter((p) => p.kind === 'payment')
    .map((p) => {
      assertHalalas(p.amount, 'refund amount');
      return { method: p.method, amount: p.amount };
    });
}
