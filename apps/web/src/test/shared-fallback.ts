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

  // ── M3 (shared order/shift.ts and kds/tickets.ts, M3.3a) ──
  const expectedCash: S['expectedCash'] = (i) => {
    const pay = i.payments.filter((p) => p.shiftId === i.shiftId && p.method === 'cash');
    const cm = i.cashMovements.filter((m) => m.shiftId === i.shiftId);
    const sum = (xs: readonly { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);
    return (
      i.openingFloat +
      sum(pay.filter((p) => p.kind === 'payment')) -
      sum(pay.filter((p) => p.kind === 'refund')) +
      sum(cm.filter((m) => m.type === 'in')) -
      sum(cm.filter((m) => m.type === 'out'))
    );
  };

  const closeVariance: S['closeVariance'] = (expected, counted) => {
    const variance = counted - expected;
    return { variance, needsApproval: variance !== 0 };
  };

  const computeShiftReport: S['computeShiftReport'] = (i) => {
    const sid = i.shift.id;
    if ((i.kind === 'z') !== (i.close !== undefined)) throw new RangeError('close iff z');
    const user = (id: string) => ({ id, ...(i.users.get(id) ?? { nameAr: '—', nameEn: '—' }) });
    const inv = i.invoices.filter((x) => x.shiftId === sid);
    const sales = inv.filter((x) => x.type === 'simplified');
    const credits = inv.filter((x) => x.type === 'credit_note');
    const sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
    const pays = i.payments.filter((p) => p.shiftId === sid);
    const cms = i.cashMovements.filter((m) => m.shiftId === sid);
    const orders = i.orders.filter((o) => o.shiftId === sid);
    const cashPay = pays.filter((p) => p.method === 'cash' && p.kind === 'payment');
    const cashRef = pays.filter((p) => p.method === 'cash' && p.kind === 'refund');
    const expected = expectedCash({
      shiftId: sid,
      openingFloat: i.shift.openingFloat,
      payments: pays,
      cashMovements: cms,
    });
    const counted = i.close ? i.close.countedCash : null;
    const variance = counted === null ? null : counted - expected;
    const s = {
      count: sales.length,
      gross: sum(sales, (x) => x.grossTotal),
      discounts: sum(sales, (x) => x.discountTotal),
      total: sum(sales, (x) => x.total),
      vat: sum(sales, (x) => x.vatTotal),
      net: sum(sales, (x) => x.netTotal),
    };
    const r = {
      count: credits.length,
      total: sum(credits, (x) => x.total),
      vat: sum(credits, (x) => x.vatTotal),
      net: sum(credits, (x) => x.netTotal),
    };
    const docs = [...inv].sort((a, b) => a.counter - b.counter);
    const typeOf = (orderId: string) => orders.find((o) => o.id === orderId)?.type ?? 'takeaway';
    return {
      kind: i.kind,
      shiftId: sid,
      branchId: i.shift.branchId,
      deviceId: i.shift.deviceId,
      deviceCode: i.deviceCode,
      businessDate: i.shift.businessDate,
      openedAt: i.shift.openedAt,
      openedBy: user(i.shift.openedBy),
      closedAt: i.close?.closedAt ?? null,
      closedBy: i.close ? user(i.close.closedBy) : null,
      closeApprovedBy: i.close?.closeApprovedBy ? user(i.close.closeApprovedBy) : null,
      generatedAt: i.generatedAt,
      currency: 'SAR',
      sales: s,
      refunds: r,
      netSales: { total: s.total - r.total, vat: s.vat - r.vat, net: s.net - r.net },
      orders: {
        paid: orders.filter((o) => o.status === 'paid' || o.status === 'refunded').length,
        cancelled: orders.filter((o) => o.status === 'cancelled').length,
        cancelledTotal: sum(
          orders.filter((o) => o.status === 'cancelled'),
          (o) => o.total,
        ),
        active: orders.filter((o) => a.isActiveOrderStatus(o.status)).length,
        averageTicket: s.count ? a.roundHalfUpDiv(s.total, s.count) : 0,
      },
      byOrderType: a.ORDER_TYPES.map((type) => {
        const xs = sales.filter((x) => typeOf(x.orderId) === type);
        return { type, count: xs.length, total: sum(xs, (x) => x.total) };
      }),
      payments: a.PAYMENT_METHODS.map((method) => {
        const p = pays.filter((x) => x.method === method && x.kind === 'payment');
        const q = pays.filter((x) => x.method === method && x.kind === 'refund');
        const amount = sum(p, (x) => x.amount);
        const refunds = sum(q, (x) => x.amount);
        return {
          method,
          count: p.length,
          amount,
          refundCount: q.length,
          refunds,
          net: amount - refunds,
        };
      }),
      cash: {
        openingFloat: i.shift.openingFloat,
        sales: sum(cashPay, (x) => x.amount),
        refunds: sum(cashRef, (x) => x.amount),
        cashIn: sum(
          cms.filter((m) => m.type === 'in'),
          (m) => m.amount,
        ),
        cashOut: sum(
          cms.filter((m) => m.type === 'out'),
          (m) => m.amount,
        ),
        expected,
        counted,
        variance,
        tendered: sum(cashPay, (x) => x.tendered ?? 0),
        changeGiven: sum(cashPay, (x) => x.changeGiven ?? 0),
      },
      cashMovements: [...cms]
        .sort((x, y) =>
          x.createdAt === y.createdAt ? (x.id < y.id ? -1 : 1) : x.createdAt < y.createdAt ? -1 : 1,
        )
        .map((m) => ({
          id: m.id,
          type: m.type,
          amount: m.amount,
          reason: m.reason,
          createdAt: m.createdAt,
          user: user(m.userId),
          approvedBy: m.approvedBy ? user(m.approvedBy) : null,
        })),
      documents: {
        first: docs[0]?.invoiceNumber ?? null,
        last: docs[docs.length - 1]?.invoiceNumber ?? null,
        count: docs.length,
      },
      byCashier: [...new Set(sales.map((x) => x.receivedBy))].map((id) => {
        const xs = sales.filter((x) => x.receivedBy === id);
        return { user: user(id), count: xs.length, total: sum(xs, (x) => x.total) };
      }),
    };
  };

  const RANK = { new: 0, preparing: 1, ready: 2 } as const;
  const deriveKdsTicketStatus: S['deriveKdsTicketStatus'] = (st) => {
    if (!st.length) throw new RangeError('empty');
    return st.reduce((m, x) => (RANK[x] < RANK[m] ? x : m));
  };
  const kdsClearAt: S['kdsClearAt'] = (t) => {
    if (t.status !== 'ready') return null;
    if (!t.readyAt) throw new RangeError('readyAt');
    if (t.paidAt && Date.parse(t.paidAt) >= Date.parse(t.readyAt)) return t.paidAt;
    return new Date(Date.parse(t.readyAt) + a.KDS_READY_CLEAR_MS).toISOString();
  };
  const isKdsTicketCleared: S['isKdsTicketCleared'] = (t, now) =>
    t.clearAt !== null && now >= Date.parse(t.clearAt);
  const kdsTicketMatchesStation: S['kdsTicketMatchesStation'] = (t, f) =>
    f === null || t.stationId === null || t.stationId === f;
  const orderKitchenSummary: S['orderKitchenSummary'] = (lines) => {
    const sent = lines.filter((l) => l.sentAt !== null && l.kitchenStatus !== 'pending');
    if (!sent.length) {
      return {
        state: 'none',
        sentCount: 0,
        readyCount: 0,
        readyAt: null,
        servedCount: 0,
        servedAt: null,
      };
    }
    const state = deriveKdsTicketStatus(sent.map((l) => l.kitchenStatus as keyof typeof RANK));
    const ready = sent.filter((l) => l.kitchenStatus === 'ready');
    const readyAt =
      state === 'ready'
        ? ready.reduce<string | null>(
            (m, l) => (l.readyAt && (!m || l.readyAt > m) ? l.readyAt : m),
            null,
          )
        : null;
    const served = ready.filter((l) => l.servedAt != null).map((l) => l.servedAt!);
    const servedAt =
      state === 'ready' && served.length === sent.length
        ? served.reduce((m, x) => (x > m ? x : m))
        : null;
    return {
      state,
      sentCount: sent.length,
      readyCount: ready.length,
      readyAt,
      servedCount: served.length,
      servedAt,
    };
  };

  return {
    businessDateOf,
    nextTicketSeq,
    expectedCash,
    closeVariance,
    computeShiftReport,
    deriveKdsTicketStatus,
    kdsClearAt,
    isKdsTicketCleared,
    kdsTicketMatchesStation,
    orderKitchenSummary,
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
