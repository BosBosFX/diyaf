import { createHash } from 'node:crypto';
import type * as Shared from '@diyaf/shared';

/*
 * M2.3b tests run while packages/shared order/zatca/time/receipt (M2.1/M2.2) are still stubs.
 * `withSharedFallbacks(actual)` wraps the shared functions the sales repo calls: the REAL
 * function runs first, and only if it throws "not implemented" does a minimal reference fake
 * (below) answer. Once shared lands, these tests run against the real code automatically.
 *
 * `sharedOverrides[name]` replaces a function outright (failure injection in tests).
 *
 * Usage (vi.mock is hoisted):
 *   vi.mock('@diyaf/shared', async (orig) =>
 *     (await import('./shared-fallback')).withSharedFallbacks(await orig()));
 */

type S = typeof Shared;
type Fn = (...args: never[]) => unknown;

export const sharedOverrides: Partial<Record<keyof S, Fn>> = {};
/** Names that fell back to a fake at least once (reported by the tests). */
export const usedFallbacks = new Set<string>();

const isNotImplemented = (e: unknown) => e instanceof Error && /not implemented/i.test(e.message);

function fakes(a: S) {
  const businessDateOf: S['businessDateOf'] = (instant, timeZone = a.DEFAULT_TIMEZONE) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(instant));

  const nextTicketSeq: S['nextTicketSeq'] = (cur, shiftId) =>
    cur && cur.shiftId === shiftId ? { shiftId, last: cur.last + 1 } : { shiftId, last: 1 };

  const recomputeOrder: S['recomputeOrder'] = (order, lines) => {
    if (!lines.length) throw new a.OrderMathError('empty_order');
    const sorted = [...lines].sort((x, y) => x.lineNo - y.lineNo);
    const bases = sorted.map((l) => {
      const modifiersUnitTotal = l.modifiers.reduce((s, m) => s + m.priceDelta * m.qty, 0);
      const gross = (l.unitPrice + modifiersUnitTotal) * l.qty;
      const lineDiscount =
        l.discountType === 'percent'
          ? a.percentOf(gross, l.discountValue!)
          : l.discountType === 'amount'
            ? l.discountValue!
            : 0;
      return { modifiersUnitTotal, gross, lineDiscount };
    });
    const weights = bases.map((b) => b.gross - b.lineDiscount);
    const base = weights.reduce((s, w) => s + w, 0);
    const od =
      order.discountType === 'percent'
        ? a.percentOf(base, order.discountValue!)
        : order.discountType === 'amount'
          ? order.discountValue!
          : 0;
    if (od > base) throw new a.OrderMathError('order_discount_exceeds_base');
    const shares = od ? a.allocateProportionally(od, weights) : weights.map(() => 0);
    const out = sorted.map((l, i) => {
      const b = bases[i]!;
      const total = b.gross - b.lineDiscount - shares[i]!;
      const { net, vat } = a.splitVatInclusive(total, l.vatRateBp);
      return {
        ...l,
        orderId: order.id,
        branchId: order.branchId,
        modifiersUnitTotal: b.modifiersUnitTotal,
        gross: b.gross,
        lineDiscount: b.lineDiscount,
        orderDiscountShare: shares[i]!,
        total,
        net,
        vat,
      };
    });
    const sum = (k: 'gross' | 'net' | 'vat' | 'total') => out.reduce((s, l) => s + l[k], 0);
    return {
      order: {
        ...order,
        grossTotal: sum('gross'),
        discountTotal: out.reduce((s, l) => s + l.lineDiscount + l.orderDiscountShare, 0),
        netTotal: sum('net'),
        vatTotal: sum('vat'),
        total: sum('total'),
      },
      lines: out,
    };
  };

  const requiresManagerApproval: S['requiresManagerApproval'] = (t, bp) =>
    t.grossTotal > 0 && t.discountTotal * 10000 > bp * t.grossTotal;

  const planPayments: S['planPayments'] = (total, tenders) => {
    let due = total;
    let change = 0;
    const payments: ReturnType<S['planPayments']>['payments'] = [];
    const issues: ReturnType<S['planPayments']>['issues'] = [];
    for (const t of tenders.filter((x) => x.method === 'card')) {
      if (!(t.amount > 0)) issues.push('amount_not_positive');
      else if (due === 0) issues.push('nothing_due');
      else if (t.amount > due) issues.push('card_exceeds_due');
      else {
        payments.push({
          method: 'card',
          amount: t.amount,
          tendered: null,
          changeGiven: null,
          reference: t.reference?.trim() || null,
        });
        due -= t.amount;
      }
    }
    const cash = tenders.filter((x) => x.method === 'cash');
    if (cash.length > 1) issues.push('multiple_cash');
    const c = cash[0];
    if (c) {
      if (!(c.amount > 0)) issues.push('amount_not_positive');
      else if (due === 0) issues.push('nothing_due');
      else {
        const applied = Math.min(c.amount, due);
        change = c.amount - applied;
        payments.push({
          method: 'cash',
          amount: applied,
          tendered: c.amount,
          changeGiven: change,
          reference: null,
        });
        due -= applied;
      }
    }
    return {
      payments,
      applied: total - due,
      remaining: due,
      change,
      complete: due === 0 && issues.length === 0,
      issues,
    };
  };

  const planRefundPayments: S['planRefundPayments'] = (originals) =>
    originals
      .filter((p) => p.kind === 'payment')
      .map((p) => ({ method: p.method, amount: p.amount }));

  const issueInvoice: S['issueInvoice'] = (chain, input) => {
    if ((input.type === 'credit_note') !== (input.credit !== null)) throw new RangeError('credit');
    const paid = input.payments.reduce((s, p) => s + p.amount, 0);
    const o = input.aggregate.order;
    if (paid !== o.total) throw new RangeError('payments ≠ total');
    const counter = chain.lastCounter + 1;
    const issuedAt = new Date(input.issuedAt).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const invoice = {
      id: input.id,
      branchId: input.branchId,
      deviceId: input.device.id,
      shiftId: input.shiftId,
      orderId: o.id,
      type: input.type,
      originalInvoiceId: input.credit?.originalInvoiceId ?? null,
      creditReason: input.credit?.reason ?? null,
      approvedBy: input.credit?.approvedBy ?? null,
      counter,
      invoiceNumber: `${input.device.code}-${String(counter).padStart(6, '0')}`,
      issuedAt,
      businessDate: input.businessDate,
      sellerName: input.seller.name,
      sellerVatNumber: input.seller.vatNumber,
      grossTotal: o.grossTotal,
      discountTotal: o.discountTotal,
      total: o.total,
      vatTotal: o.vatTotal,
      netTotal: o.netTotal,
      previousHash: chain.lastHash,
      hash: '',
      hashScheme: 'json-v1' as const,
      qrBase64: '',
      receivedBy: input.receivedBy,
    };
    invoice.hash = createHash('sha256')
      .update(JSON.stringify({ invoice, lines: input.aggregate.lines, payments: input.payments }))
      .digest('base64');
    invoice.qrBase64 = Buffer.from(
      `${invoice.sellerName}|${invoice.sellerVatNumber}|${issuedAt}|${o.total}|${o.vatTotal}`,
    ).toString('base64');
    return { invoice, nextChainState: { lastCounter: counter, lastHash: invoice.hash } };
  };

  const buildReceiptModel: S['buildReceiptModel'] = (input) =>
    ({ fake: true, input }) as unknown as ReturnType<S['buildReceiptModel']>;

  return {
    businessDateOf,
    nextTicketSeq,
    recomputeOrder,
    requiresManagerApproval,
    planPayments,
    planRefundPayments,
    issueInvoice,
    buildReceiptModel,
  };
}

export function withSharedFallbacks(actual: S): S {
  const f = fakes(actual);
  const out: Record<string, unknown> = { ...actual };
  for (const [name, fake] of Object.entries(f) as [keyof typeof f, Fn][]) {
    const real = actual[name] as unknown as Fn;
    out[name] = (...args: never[]) => {
      const o = sharedOverrides[name];
      if (o) return o(...args);
      try {
        return real(...args);
      } catch (e) {
        if (!isNotImplemented(e)) throw e;
        usedFallbacks.add(name);
        return fake(...args);
      }
    };
  }
  return out as S;
}
