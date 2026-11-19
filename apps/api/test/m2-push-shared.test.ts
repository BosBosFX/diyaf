import {
  DEFAULT_PIH,
  issueInvoice,
  newId,
  orderAggregateIssues,
  recomputeOrder,
  type OrderLineDraft,
  type OrderBase,
} from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invoiceCounters, invoices, orders } from '../src/db/schema';
import { createTestApp, type TestCtx } from './helpers';
import {
  createFixture,
  makeLine,
  makeOrder,
  makePayment,
  nowIso,
  op,
  openShift,
  pushOps,
  upsertOp,
  type Fixture,
} from './m2-helpers';

/* Uses the REAL shared orderAggregateIssues, recomputeOrder and issueInvoice (no mocks). */
let ctx: TestCtx;
let f: Fixture;

beforeAll(async () => {
  ctx = await createTestApp();
  f = await createFixture(ctx, 'SHR');
  await openShift(ctx, f);
});
afterAll(async () => {
  await ctx.close();
});

describe('server-side integrity recompute', () => {
  it('the test fixtures agree with the shared math (plain and with an order discount)', () => {
    const id = newId();
    expect(orderAggregateIssues(makeOrder(f, { id, lines: [makeLine(f, id)] }))).toEqual([]);
    const idD = newId();
    const disc = makeOrder(f, {
      id: idD,
      lines: [makeLine(f, idD, { orderDiscountShare: 100 })],
      over: { discountApprovedBy: f.managerId },
    });
    expect(orderAggregateIssues(disc)).toEqual([]);
  });

  it('order.upsert with a consistent-looking but wrong VAT is rejected TOTALS_MISMATCH and writes nothing', async () => {
    const id = newId();
    const good = makeLine(f, id);
    // vat +1 / net -1 on the line AND the order: zod identities still hold, the recompute does not
    const bad = { ...good, vat: good.vat + 1, net: good.net - 1 };
    const agg = makeOrder(f, { id, lines: [bad] });
    const r = await pushOps(ctx.app, f.dev, [op('order', 'upsert', agg)]);
    expect(r.results[0]).toMatchObject({ status: 'rejected', error: { code: 'TOTALS_MISMATCH' } });
    expect(await ctx.db.select().from(orders).where(eq(orders.id, id))).toHaveLength(0);
    // replaying returns the same error
    const again = await pushOps(ctx.app, f.dev, [
      { ...op('order', 'upsert', agg), opId: r.results[0]!.opId },
    ]);
    expect(again.results[0]).toEqual(r.results[0]);
  });

  it('a wrong order discount allocation is rejected TOTALS_MISMATCH', async () => {
    const id = newId();
    const a = makeLine(f, id, { lineNo: 1 });
    const b = makeLine(f, id, { lineNo: 2, qty: 1 });
    // 100 discount allocated wholly to line b instead of proportionally
    const lines = [a, makeLine(f, id, { id: b.id, lineNo: 2, qty: 1, orderDiscountShare: 100 })];
    const r = await pushOps(ctx.app, f.dev, [
      upsertOp(f, { id, lines, over: { discountApprovedBy: f.managerId } }),
    ]);
    expect(r.results[0]).toMatchObject({ status: 'rejected', error: { code: 'TOTALS_MISMATCH' } });
  });
});

describe('a sale built with the real shared code', () => {
  it('recomputeOrder + issueInvoice -> settle is applied, chain_ok, mirror updated', async () => {
    const id = newId();
    const line = makeLine(f, id, { sent: true });
    const { modifiers: _m, ...rest } = line;
    void rest;
    const base: OrderBase = (() => {
      const o = makeOrder(f, { id, lines: [line], status: 'paid', version: 2 }).order;
      const { grossTotal: _g, discountTotal: _d, total: _t, vatTotal: _v, netTotal: _n, ...b } = o;
      void [_g, _d, _t, _v, _n];
      return b;
    })();
    const draft: OrderLineDraft = {
      id: line.id,
      lineNo: 1,
      itemId: line.itemId,
      nameAr: line.nameAr,
      nameEn: line.nameEn,
      stationId: null,
      qty: line.qty,
      unitPrice: line.unitPrice,
      discountType: null,
      discountValue: null,
      discountReason: null,
      vatRateBp: 1500,
      note: null,
      kitchenStatus: 'new',
      sentAt: line.sentAt,
      preparingAt: null,
      readyAt: null,
      createdAt: line.createdAt,
      modifiers: line.modifiers,
    };
    const agg = recomputeOrder(base, [draft]);
    const payId = newId();
    const { invoice } = issueInvoice(
      { lastCounter: 0, lastHash: DEFAULT_PIH },
      {
        id: newId(),
        type: 'simplified',
        device: { id: f.dev.id, code: f.dev.code },
        branchId: f.tenant.branchId,
        shiftId: f.shiftId,
        businessDate: agg.order.businessDate,
        issuedAt: nowIso(),
        seller: { name: 'مطعم', vatNumber: '300000000000003' },
        aggregate: agg,
        payments: [{ id: payId, method: 'cash', amount: agg.order.total }],
        receivedBy: f.tenant.cashierId,
        credit: null,
      },
    );
    const payment = { ...makePayment(f, agg.order, invoice), id: payId };
    const r = await pushOps(ctx.app, f.dev, [
      op('order', 'settle', { order: agg.order, lines: agg.lines, payments: [payment], invoice }),
    ]);
    expect(r.results[0], JSON.stringify(r.results[0])).toMatchObject({ status: 'applied' });
    const [inv] = await ctx.db.select().from(invoices).where(eq(invoices.id, invoice.id));
    expect(inv).toMatchObject({ chainOk: true, hash: invoice.hash, qrBase64: invoice.qrBase64 });
    const [c] = await ctx.db
      .select()
      .from(invoiceCounters)
      .where(eq(invoiceCounters.deviceId, f.dev.id));
    expect(c).toMatchObject({ lastCounter: 1, lastHash: invoice.hash });
  });
});
