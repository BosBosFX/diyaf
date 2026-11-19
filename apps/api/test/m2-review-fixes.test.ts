import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceCounters, invoices, orders, syncOps, users } from '../src/db/schema';
import { createTestApp, createTestTenant, type TestCtx } from './helpers';
import {
  createFixture,
  makeLine,
  makeRefund,
  makeSettle,
  op,
  openShift,
  pushOps,
  pushRaw,
  upsertOp,
  type Fixture,
} from './m2-helpers';

/* Review fixes #77-#82: error classification, always-200, soft fiscal user checks, number + hash. */
const posting = vi.hoisted(() => ({
  postEvent: vi.fn(async (..._a: unknown[]) => ({ status: 'empty' })),
}));
vi.mock('../src/services/posting', () => posting);

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => {
  posting.postEvent.mockReset();
  posting.postEvent.mockImplementation(async () => ({ status: 'empty' }));
});

async function fresh(label: string): Promise<Fixture> {
  const fx = await createFixture(ctx, label);
  await openShift(ctx, fx);
  return fx;
}
const warningsOf = async (opId: string): Promise<{ code: string }[]> => {
  const [row] = await ctx.db.select().from(syncOps).where(eq(syncOps.opId, opId));
  return ((row?.result as { warnings?: { code: string }[] } | null)?.warnings ?? []) as {
    code: string;
  }[];
};
const orderRow = async (id: string) =>
  (await ctx.db.select().from(orders).where(eq(orders.id, id)))[0];
const invoiceRow = async (id: string) =>
  (await ctx.db.select().from(invoices).where(eq(invoices.id, id)))[0];

describe('#77 error classification and #78 always 200', () => {
  it('a thrown JS error on the head op is rejected INTERNAL_OP_ERROR (safe message); later ops still apply', async () => {
    const fx = await fresh('E1');
    const head = makeSettle(fx, { counter: 1 });
    const tail = upsertOp(fx, { lines: [makeLine(fx, newId())] });
    posting.postEvent.mockRejectedValueOnce(new Error('secret SQL: select * from users'));
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', head), tail]);
    expect(r.results.map((x) => x.status)).toEqual(['rejected', 'applied']);
    expect(r.results[0]?.error?.code).toBe('INTERNAL_OP_ERROR');
    expect(r.results[0]?.error?.message).not.toMatch(/secret|select/);
    expect(await orderRow(head.order.id)).toBeUndefined(); // rolled back
    // the rejection is recorded: a replay returns the same error
    const again = await pushOps(ctx.app, fx.dev, [
      { ...op('order', 'settle', head), opId: r.results[0]!.opId },
    ]);
    expect(again.results[0]).toEqual(r.results[0]);
  });

  it('a SQLSTATE 22xxx / 23xxx error is rejected VALIDATION_FAILED; later ops still apply', async () => {
    const fx = await fresh('E2');
    const bad = makeSettle(fx, { counter: 1 });
    const good = upsertOp(fx, { lines: [makeLine(fx, newId())] });
    posting.postEvent.mockRejectedValueOnce(
      Object.assign(new Error('bad byte'), { code: '22021' }),
    );
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', bad), good]);
    expect(r.results.map((x) => x.status)).toEqual(['rejected', 'applied']);
    expect(r.results[0]?.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(r.results[0]?.error?.message).toMatch(/invalid data: 22021/);
    posting.postEvent.mockRejectedValueOnce(
      Object.assign(new Error('dup'), { code: '23505', constraint: 'x_uq' }),
    );
    const bad2 = makeSettle(fx, { counter: 1 });
    const r2 = await pushOps(ctx.app, fx.dev, [op('order', 'settle', bad2)]);
    expect(r2.results[0]?.error?.message).toMatch(/constraint violated: x_uq/);
  });

  it.each(['ECONNRESET', '08006', '40001', '40P01', '55P03', '57P01', '53300'])(
    'transient %s stops the batch (not_processed), nothing recorded',
    async (code) => {
      const fx = await fresh(`E3-${code}`);
      const a = makeSettle(fx, { counter: 1 });
      const b = upsertOp(fx, { lines: [makeLine(fx, newId())] });
      posting.postEvent.mockRejectedValueOnce(Object.assign(new Error('t'), { code }));
      const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', a), b]);
      expect(r.results.map((x) => x.status)).toEqual(['not_processed', 'not_processed']);
      expect(
        await ctx.db.select().from(syncOps).where(eq(syncOps.opId, r.results[0]!.opId)),
      ).toHaveLength(0);
    },
  );

  it('an all-not_processed batch answers HTTP 200, not 500', async () => {
    const fx = await fresh('E4');
    posting.postEvent.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'ECONNRESET' }));
    const res = await pushRaw(ctx.app, fx.dev.token, {
      deviceId: fx.dev.id,
      ops: [op('order', 'settle', makeSettle(fx, { counter: 1 }))],
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { results: { status: string }[] }).results[0]?.status).toBe(
      'not_processed',
    );
  });
});

describe('#80 fiscal ops are soft on user state', () => {
  it('a demoted approver and a user moved to another branch -> applied with warnings', async () => {
    const fx = await fresh('U1');
    const id = newId();
    const line = makeLine(fx, id, { sent: true, orderDiscountShare: 100 });
    const s = makeSettle(fx, { orderId: id, lines: [line], counter: 1 });
    s.order.discountApprovedBy = fx.managerId;
    // the approving manager is demoted AFTER the offline sale; the cashier is moved to another branch
    await ctx.db.update(users).set({ role: 'cashier' }).where(eq(users.id, fx.managerId));
    const { branches } = await import('../src/db/schema');
    const b2 = newId();
    await ctx.db.insert(branches).values({
      id: b2,
      tenantId: fx.tenant.tenantId,
      changeSeq: 0,
      code: 'B7',
      nameAr: 'ف',
      nameEn: 'B7',
    });
    await ctx.db.update(users).set({ branchId: b2 }).where(eq(users.id, fx.tenant.cashierId));
    const opx = op('order', 'settle', s);
    const r = await pushOps(ctx.app, fx.dev, [opx]);
    expect(r.results[0]?.status, JSON.stringify(r.results[0])).toBe('applied');
    expect((await orderRow(id))?.status).toBe('paid');
    const codes = (await warningsOf(opx.opId)).map((w) => w.code);
    expect(codes).toContain('APPROVER_ROLE_CHANGED');
    expect(codes).toContain('USER_OTHER_BRANCH');
  });

  it('a refund approved by a since-demoted manager is applied with a warning', async () => {
    const fx = await fresh('U2');
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    await ctx.db.update(users).set({ role: 'cashier' }).where(eq(users.id, fx.managerId));
    const refund = makeRefund(fx, s, 2);
    const o = op('order', 'refund', refund);
    const r = await pushOps(ctx.app, fx.dev, [o]);
    expect(r.results[0]?.status).toBe('applied');
    expect((await warningsOf(o.opId)).map((w) => w.code)).toContain('APPROVER_ROLE_CHANGED');
  });

  it('a user of ANOTHER TENANT is still a hard reject on settle and refund', async () => {
    const fx = await fresh('U3');
    const foreign = await createTestTenant(ctx.db, 'U3F');
    const s = makeSettle(fx, { counter: 1 });
    s.payments[0]!.receivedBy = foreign.cashierId;
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    expect(r.results[0]).toMatchObject({ status: 'rejected', error: { code: 'USER_NOT_ALLOWED' } });
    expect(await orderRow(s.order.id)).toBeUndefined();
    const ok = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', ok)]);
    const refund = makeRefund(fx, ok, 2, { approvedBy: foreign.ownerId });
    const r2 = await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);
    expect(r2.results[0]?.error?.code).toBe('USER_NOT_ALLOWED');
  });

  it('non-fiscal ops keep the hard checks (upsert with a demoted discount approver)', async () => {
    const fx = await fresh('U4');
    await ctx.db.update(users).set({ role: 'cashier' }).where(eq(users.id, fx.managerId));
    const id = newId();
    const r = await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, {
        id,
        lines: [makeLine(fx, id, { orderDiscountShare: 100 })],
        over: { discountApprovedBy: fx.managerId },
      }),
    ]);
    expect(r.results[0]?.error?.code).toBe('USER_NOT_ALLOWED');
  });
});

describe('#82 invoice number and hash', () => {
  it('a number that is not <device code>-<counter> is rejected INVOICE_NUMBER_MISMATCH (settle and refund)', async () => {
    const fx = await fresh('N1');
    const bad = makeSettle(fx, { counter: 1, inv: { number: 'P99-000001' } });
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', bad)]);
    expect(r.results[0]?.error?.code).toBe('INVOICE_NUMBER_MISMATCH');
    expect(await orderRow(bad.order.id)).toBeUndefined();
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const refund = makeRefund(fx, s, 2);
    refund.invoice.invoiceNumber = 'P99-000002';
    const r2 = await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);
    expect(r2.results[0]?.error?.code).toBe('INVOICE_NUMBER_MISMATCH');
    expect((await orderRow(s.order.id))?.status).toBe('paid');
  });

  it('a correct hash keeps chain_ok; a wrong hash is accepted with chain_ok=false + HASH_MISMATCH', async () => {
    const fx = await fresh('H1');
    const good = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', good)]);
    expect((await invoiceRow(good.invoice.id))?.chainOk).toBe(true);
    const tampered = makeSettle(fx, {
      counter: 2,
      inv: { hash: Buffer.from('forged').toString('base64') },
    });
    const o = op('order', 'settle', tampered);
    const r = await pushOps(ctx.app, fx.dev, [o]);
    expect(r.results[0]?.status).toBe('applied');
    expect((await invoiceRow(tampered.invoice.id))?.chainOk).toBe(false);
    expect((await warningsOf(o.opId)).map((w) => w.code)).toContain('HASH_MISMATCH');
    const [c] = await ctx.db
      .select()
      .from(invoiceCounters)
      .where(eq(invoiceCounters.deviceId, fx.dev.id));
    expect(c).toMatchObject({ lastCounter: 2, lastHash: tampered.invoice.hash });
  });
});

describe('#81 refund consistency', () => {
  it('different refund methods and a business date off the shift are warnings, applied anyway', async () => {
    const fx = await fresh('R1');
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const refund = makeRefund(fx, s, 2);
    refund.payments = refund.payments.map((p) => ({
      ...p,
      method: 'card' as const,
      businessDate: '2026-11-20',
    }));
    refund.invoice = { ...refund.invoice, businessDate: '2026-11-20' };
    const o = op('order', 'refund', refund);
    const r = await pushOps(ctx.app, fx.dev, [o]);
    expect(r.results[0]?.status, JSON.stringify(r.results[0])).toBe('applied');
    const codes = (await warningsOf(o.opId)).map((w) => w.code);
    expect(codes).toEqual(
      expect.arrayContaining(['REFUND_METHODS_DIFFER', 'BUSINESS_DATE_MISMATCH']),
    );
    expect((await orderRow(s.order.id))?.status).toBe('refunded');
  });

  it('credit-note totals different from the original stay a hard VALIDATION_FAILED', async () => {
    const fx = await fresh('R2');
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const refund = makeRefund(fx, s, 2);
    const t = s.order.total - 100;
    refund.invoice = { ...refund.invoice, grossTotal: t, total: t, netTotal: t - 10, vatTotal: 10 };
    refund.payments = [{ ...refund.payments[0]!, amount: t }];
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);
    expect(r.results[0]).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION_FAILED' },
    });
    expect((await orderRow(s.order.id))?.status).toBe('paid');
  });
});
