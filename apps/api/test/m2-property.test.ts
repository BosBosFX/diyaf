import { type InvoiceChainState } from '@diyaf/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invoiceCounters, invoices, orderLines, orders, payments } from '../src/db/schema';
import { createTestApp, type TestCtx } from './helpers';
import {
  addPosDevice,
  createFixture,
  openShift,
  pushOps,
  shiftOpenPayload,
  op,
  type Fixture,
  type PosDevice,
} from './m2-helpers';
import {
  EMPTY_CHAIN,
  buildRandomSale,
  createRandomCatalog,
  rng,
  type BuiltSale,
  type RandomCatalog,
} from './m2-random-sales';

/*
 * M2.7 property tests. Carts are built ONLY with shared functions (buildOrderLineDraft,
 * recomputeOrder, planPayments, issueInvoice) from a seeded PRNG, then pushed as order.settle.
 * Journal posting is a no-op until M4.2 (services/posting.ts), so there is no journal to balance yet.
 */
const SEED = 20261119;
const N = 50;

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});

const batches = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

describe(`${N} seeded random carts (seed ${SEED})`, () => {
  let f: Fixture;
  const sales: BuiltSale[] = [];
  let ids: string[] = [];

  beforeAll(async () => {
    f = await createFixture(ctx, 'PROP');
    await openShift(ctx, f);
    const cat: RandomCatalog = await createRandomCatalog(f);
    const r = rng(SEED);
    let chain: InvoiceChainState = EMPTY_CHAIN;
    for (let i = 0; i < N; i++) {
      const s = buildRandomSale(r, f, cat, f.dev, f.shiftId, chain, i + 1);
      chain = s.nextChain;
      sales.push(s);
    }
    ids = sales.map((s) => s.invoiceId);
  });

  it('exercises discounts, change and split payments (the generator is not trivial)', () => {
    expect(sales.filter((s) => s.discounted).length).toBeGreaterThan(10);
    expect(sales.filter((s) => s.change > 0).length).toBeGreaterThan(5);
    expect(new Set(sales.map((s) => s.total)).size).toBeGreaterThan(30);
  });

  it('every op is applied, and re-pushing the same ops is duplicate with no new rows', async () => {
    for (const chunk of batches(sales, 10)) {
      const res = await pushOps(
        ctx.app,
        f.dev,
        chunk.map((s) => s.op),
      );
      for (const x of res.results)
        expect(x, JSON.stringify(x)).toMatchObject({ status: 'applied' });
    }
    const before = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(invoices)
      .where(eq(invoices.deviceId, f.dev.id));
    for (const chunk of batches(sales, 25)) {
      const again = await pushOps(
        ctx.app,
        f.dev,
        chunk.map((s) => s.op),
      );
      for (const x of again.results) expect(x.status).toBe('duplicate');
    }
    const after = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(invoices)
      .where(eq(invoices.deviceId, f.dev.id));
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('the device chain is gapless, chain_ok, and the counter row matches the last invoice', async () => {
    const rows = (await ctx.db.select().from(invoices).where(eq(invoices.deviceId, f.dev.id))).sort(
      (a, b) => a.counter - b.counter,
    );
    expect(rows).toHaveLength(N);
    rows.forEach((row, i) => {
      expect(row.counter).toBe(i + 1);
      expect(row.chainOk).toBe(true);
      expect(row.invoiceNumber).toBe(`${f.dev.code}-${String(i + 1).padStart(6, '0')}`);
      if (i > 0) expect(row.previousHash).toBe(rows[i - 1]!.hash);
    });
    const [c] = await ctx.db
      .select()
      .from(invoiceCounters)
      .where(eq(invoiceCounters.deviceId, f.dev.id));
    expect(c).toMatchObject({ lastCounter: N, lastHash: rows[N - 1]!.hash });
  });

  it('money: sum(invoice totals) = sum(payments) = sum(tendered) - change; identities hold per order', async () => {
    const [inv] = await ctx.db
      .select({ t: sql<string>`sum(${invoices.total})`, v: sql<string>`sum(${invoices.vatTotal})` })
      .from(invoices)
      .where(eq(invoices.deviceId, f.dev.id));
    const [pay] = await ctx.db
      .select({
        amount: sql<string>`sum(${payments.amount})`,
        // cash rows carry tendered; card rows tender exactly their amount
        tendered: sql<string>`sum(coalesce(${payments.tendered}, ${payments.amount}))`,
        change: sql<string>`sum(coalesce(${payments.changeGiven}, 0))`,
      })
      .from(payments)
      .where(eq(payments.deviceId, f.dev.id));
    const expectedTotal = sales.reduce((s, x) => s + x.total, 0);
    expect(Number(inv!.t)).toBe(expectedTotal);
    expect(Number(pay!.amount)).toBe(expectedTotal);
    expect(Number(pay!.tendered) - Number(pay!.change)).toBe(expectedTotal);
    expect(Number(pay!.change)).toBe(sales.reduce((s, x) => s + x.change, 0));

    // per order: lines sum to the header; total = net + vat; invoice copies the order
    const rows = await ctx.db
      .select({
        total: orders.total,
        vat: orders.vatTotal,
        net: orders.netTotal,
        gross: orders.grossTotal,
        disc: orders.discountTotal,
        lt: sql<string>`sum(${orderLines.total})`,
        lv: sql<string>`sum(${orderLines.vat})`,
        ln: sql<string>`sum(${orderLines.net})`,
        lg: sql<string>`sum(${orderLines.gross})`,
        ld: sql<string>`sum(${orderLines.lineDiscount} + ${orderLines.orderDiscountShare})`,
        itotal: invoices.total,
        ivat: invoices.vatTotal,
      })
      .from(orders)
      .innerJoin(orderLines, eq(orderLines.orderId, orders.id))
      .innerJoin(invoices, eq(invoices.orderId, orders.id))
      .where(eq(orders.deviceId, f.dev.id))
      .groupBy(orders.id, invoices.id);
    expect(rows).toHaveLength(N);
    for (const o of rows) {
      expect(Number(o.lt)).toBe(o.total);
      expect(Number(o.lv)).toBe(o.vat);
      expect(Number(o.ln)).toBe(o.net);
      expect(Number(o.lg)).toBe(o.gross);
      expect(Number(o.ld)).toBe(o.disc);
      expect(o.net + o.vat).toBe(o.total);
      expect(o.gross - o.disc).toBe(o.total);
      expect([o.itotal, o.ivat]).toEqual([o.total, o.vat]);
    }
    expect(Number(inv!.v)).toBe(rows.reduce((s, o) => s + o.vat, 0));
  });

  it('the orders are all paid and linked to their invoices', async () => {
    const rows = await ctx.db.select().from(orders).where(eq(orders.deviceId, f.dev.id));
    expect(rows.every((o) => o.status === 'paid')).toBe(true);
    expect(new Set(rows.map((o) => o.id))).toEqual(new Set(sales.map((s) => s.orderId)));
    expect(ids).toHaveLength(N);
  });
});

describe('two devices in one tenant, pushing concurrently', () => {
  let f: Fixture;
  let devB: PosDevice;
  let shiftB: string;
  const PER = 12;

  beforeAll(async () => {
    f = await createFixture(ctx, 'TWO');
    await openShift(ctx, f);
    devB = await addPosDevice(f, 'POS B');
    shiftB = crypto.randomUUID();
    const r = await pushOps(ctx.app, devB, [op('shift', 'open', shiftOpenPayload(f, shiftB))]);
    expect(r.results[0]?.status).toBe('applied');
  });

  it('chains are independent per device and invoice numbers are unique per tenant', async () => {
    const cat = await createRandomCatalog(f);
    const r = rng(777);
    const build = (dev: PosDevice, shiftId: string) => {
      let chain: InvoiceChainState = EMPTY_CHAIN;
      return Array.from({ length: PER }, (_, i) => {
        const s = buildRandomSale(r, f, cat, dev, shiftId, chain, i + 1);
        chain = s.nextChain;
        return s;
      });
    };
    const a = build(f.dev, f.shiftId);
    const b = build(devB, shiftB);
    const run = async (dev: PosDevice, sales: BuiltSale[]) => {
      const out = [];
      for (const chunk of batches(sales, 4))
        out.push(
          ...(
            await pushOps(
              ctx.app,
              dev,
              chunk.map((s) => s.op),
            )
          ).results,
        );
      return out;
    };
    const [ra, rb] = await Promise.all([run(f.dev, a), run(devB, b)]);
    for (const x of [...ra, ...rb])
      expect(x, JSON.stringify(x)).toMatchObject({ status: 'applied' });

    const all = await ctx.db
      .select()
      .from(invoices)
      .where(eq(invoices.tenantId, f.tenant.tenantId));
    expect(all).toHaveLength(PER * 2);
    expect(new Set(all.map((i) => i.invoiceNumber)).size).toBe(PER * 2);
    expect(all.every((i) => i.chainOk)).toBe(true);
    for (const dev of [f.dev, devB]) {
      const mine = all.filter((i) => i.deviceId === dev.id).sort((x, y) => x.counter - y.counter);
      expect(mine.map((i) => i.counter)).toEqual(Array.from({ length: PER }, (_, i) => i + 1));
      expect(mine.every((i) => i.invoiceNumber.startsWith(`${dev.code}-`))).toBe(true);
      mine.forEach((i, k) => {
        if (k > 0) expect(i.previousHash).toBe(mine[k - 1]!.hash);
      });
      const [c] = await ctx.db
        .select()
        .from(invoiceCounters)
        .where(eq(invoiceCounters.deviceId, dev.id));
      expect(c).toMatchObject({ lastCounter: PER, lastHash: mine[PER - 1]!.hash });
    }
    expect(f.dev.code).not.toBe(devB.code);
  });

  it("device B cannot settle onto device A's chain (counter 1 again is chain-broken or rejected, never silently applied)", async () => {
    // device B already used counters 1..PER; replaying counter 1 with a fresh invoice id must not corrupt state
    const cat = await createRandomCatalog(f);
    const s = buildRandomSale(rng(5), f, cat, devB, shiftB, EMPTY_CHAIN, 99);
    const res = await pushOps(ctx.app, devB, [s.op]);
    const status = res.results[0]!.status;
    const [c] = await ctx.db
      .select()
      .from(invoiceCounters)
      .where(eq(invoiceCounters.deviceId, devB.id));
    if (status === 'applied') {
      // accepted but must be flagged, and the mirror must not regress
      const [row] = await ctx.db.select().from(invoices).where(eq(invoices.id, s.invoiceId));
      expect(row!.chainOk).toBe(false);
    }
    expect(c!.lastCounter).toBeGreaterThanOrEqual(PER);
  });

  it('the same batch pushed twice concurrently applies each op exactly once', async () => {
    const cat = await createRandomCatalog(f);
    const r = rng(31);
    const chain = (
      await ctx.db.select().from(invoiceCounters).where(eq(invoiceCounters.deviceId, f.dev.id))
    )[0]!;
    let st: InvoiceChainState = { lastCounter: chain.lastCounter, lastHash: chain.lastHash };
    const sales: BuiltSale[] = [];
    for (let i = 0; i < 5; i++) {
      const s = buildRandomSale(r, f, cat, f.dev, f.shiftId, st, 500 + i);
      st = s.nextChain;
      sales.push(s);
    }
    const ops = sales.map((s) => s.op);
    const [x, y] = await Promise.all([pushOps(ctx.app, f.dev, ops), pushOps(ctx.app, f.dev, ops)]);
    const statuses = [...x.results, ...y.results].map((z) => z.status);
    expect(statuses.filter((z) => z === 'applied')).toHaveLength(5);
    const rows = await ctx.db.select().from(invoices).where(eq(invoices.deviceId, f.dev.id));
    expect(rows).toHaveLength(PER + 5);
    expect(rows.every((i) => i.chainOk)).toBe(true);
  });
});
