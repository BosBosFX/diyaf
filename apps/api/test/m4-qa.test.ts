import {
  newId,
  profitLossReportSchema,
  trialBalanceReportSchema,
  vatReturnReportSchema,
  dashboardSummarySchema,
  type InvoiceChainState,
  type InvoiceDto,
  type OrderDto,
  type PaymentDto,
} from '@diyaf/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accounts,
  cashMovements,
  expenses,
  invoices,
  journalEntries,
  journalLines,
  payments,
  shifts,
  syncOps,
} from '../src/db/schema';
import { backfillPostings } from '../src/scripts/backfill-postings';
import {
  addBranch,
  bearer,
  claimsFor,
  createTestApp,
  forgeJwt,
  loginOwner,
  type TestCtx,
} from './helpers';
import { client, json } from './m1-helpers';
import {
  BUSINESS_DATE,
  createFixture,
  makeInvoice,
  makeLine,
  makeOrder,
  makeRefund,
  makeSettle,
  op,
  openShift,
  pushOps,
  type Fixture,
} from './m2-helpers';
import {
  EMPTY_CHAIN,
  buildRandomSale,
  createRandomCatalog,
  rng,
  type BuiltSale,
  type RandomCatalog,
} from './m2-random-sales';
import { makeCash, makeClose } from './m3-helpers';

/*
 * M4.4a QA: the books are right on a multi-branch, multi-shift, two-tenant day; VAT return vs the
 * documents with date boundaries; idempotency and POSTING_FAILED recovery; access matrix.
 */
let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});

const RANGE = 'from=2026-11-01&to=2026-11-30';
const sumBy = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const get = (url: string, token: string) =>
  ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: bearer(token) });

async function accountId(tenantId: string, key: string): Promise<string> {
  const [a] = await ctx.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.systemKey, key)));
  if (!a) throw new Error(`account ${key} missing`);
  return a.id;
}

type SettlePayload = {
  order: OrderDto;
  lines: ReturnType<typeof makeSettle>['lines'];
  payments: PaymentDto[];
  invoice: InvoiceDto;
};

async function second(f: Fixture, branchId: string, cashierId: string, managerId: string) {
  const res = await f.A.post('/devices', { name: 'POS B2', type: 'pos', branchId });
  if (res.statusCode !== 201) throw new Error(`device: ${res.statusCode} ${res.body}`);
  const body = json(res);
  const f2: Fixture = {
    ...f,
    tenant: { ...f.tenant, branchId, cashierId },
    managerId,
    dev: { id: body.device.id, code: body.device.code, token: body.deviceToken },
    shiftId: '',
  };
  return f2;
}

/** Pushes a random-sale sequence on `f.dev`, returns the sales and the chain state. */
async function pushSales(
  f: Fixture,
  cat: RandomCatalog,
  seed: number,
  n: number,
): Promise<{ sales: BuiltSale[]; chain: InvoiceChainState }> {
  const r = rng(seed);
  let chain: InvoiceChainState = EMPTY_CHAIN;
  const sales: BuiltSale[] = [];
  for (let i = 0; i < n; i++) {
    const s = buildRandomSale(r, f, cat, f.dev, f.shiftId, chain, i + 1);
    chain = s.nextChain;
    sales.push(s);
    const res = await pushOps(ctx.app, f.dev, [s.op]);
    expect(res.results[0], JSON.stringify(res)).toMatchObject({ status: 'applied' });
  }
  return { sales, chain };
}

// ───────────────────────────── 1. books balance on a full day ─────────────────────────────

describe('trial balance always balances: multi-branch, multi-shift, two tenants', () => {
  let f1: Fixture; // branch 1, device P1 (shift S1: over variance)
  let f1b: Fixture; // branch 1, device P1b (shift S2: 100 % discount + short variance)
  let f2: Fixture; // branch 2, device P2 (shift S3: exact)
  let b2 = '';
  let fy: Fixture; // tenant Y
  const shiftIds: string[] = [];
  let allSales: BuiltSale[] = [];
  let zeroInvoiceId = '';
  let deletedExpenseId = '';
  let yTotalDebit = 0;

  beforeAll(async () => {
    f1 = await createFixture(ctx, 'QA1');
    const br = await addBranch(ctx.db, f1.tenant);
    b2 = br.branchId;
    const cat = await createRandomCatalog(f1);

    // ── S1: branch 1, device P1: random cash/card/mixed/change sales, refund, cash in/out, OVER ──
    await openShift(ctx, f1);
    shiftIds.push(f1.shiftId);
    const s1 = await pushSales(f1, cat, 424201, 9);
    allSales = [...s1.sales];
    const first = s1.sales[0]!.op.payload as SettlePayload;
    const refund = makeRefund(f1, first as unknown as ReturnType<typeof makeSettle>, 10, {
      previousHash: s1.chain.lastHash,
    });
    const rr = await pushOps(ctx.app, f1.dev, [op('order', 'refund', refund)]);
    expect(rr.results[0], JSON.stringify(rr)).toMatchObject({ status: 'applied' });
    const cin = makeCash(f1, { type: 'in', amount: 2500 });
    const cout = makeCash(f1, { type: 'out', amount: 1000 });
    const cr = await pushOps(ctx.app, f1.dev, [
      op('cash_movement', 'create', cin),
      op('cash_movement', 'create', cout),
    ]);
    expect(cr.results.map((x) => x.status)).toEqual(['applied', 'applied']);
    const sp = s1.sales.map((s) => s.op.payload as SettlePayload);
    const closeArgs = {
      movements: [cin, cout],
      orders: sp.map((s) => s.order),
      invoices: [...sp.map((s) => s.invoice), refund.invoice],
      payments: [...sp.flatMap((s) => s.payments), ...refund.payments],
    };
    const base = makeClose(f1, closeArgs);
    const over = makeClose(f1, { ...closeArgs, counted: base.expectedCash + 300 });
    expect(over.variance).toBe(300);
    const c1 = await pushOps(ctx.app, f1.dev, [op('shift', 'close', over)]);
    expect(c1.results[0], JSON.stringify(c1)).toMatchObject({ status: 'applied' });

    // ── S2: branch 1, second device P1b: 100 % discount order + a cash sale, SHORT close ──
    const reg = await f1.A.post('/devices', { name: 'POS 1b', type: 'pos' });
    const d = json(reg);
    f1b = {
      ...f1,
      dev: { id: d.device.id, code: d.device.code, token: d.deviceToken },
      shiftId: '',
    };
    await openShift(ctx, f1b);
    shiftIds.push(f1b.shiftId);
    const oid = newId();
    const line = makeLine(f1b, oid, { sent: true, qty: 2, orderDiscountShare: 3200 });
    expect(line.total).toBe(0);
    const { order } = makeOrder(f1b, { id: oid, lines: [line], status: 'paid', version: 2 });
    const zeroInv = makeInvoice(f1b, order, { counter: 1, lines: [line], payments: [] });
    zeroInvoiceId = zeroInv.id;
    const zr = await pushOps(ctx.app, f1b.dev, [
      op('order', 'settle', { order, lines: [line], payments: [], invoice: zeroInv }),
    ]);
    expect(zr.results[0], JSON.stringify(zr)).toMatchObject({ status: 'applied' });
    const cash2 = makeSettle(f1b, { counter: 2 });
    const z2 = await pushOps(ctx.app, f1b.dev, [op('order', 'settle', cash2)]);
    expect(z2.results[0], JSON.stringify(z2)).toMatchObject({ status: 'applied' });
    const closeArgs2 = {
      orders: [order, cash2.order],
      invoices: [zeroInv, cash2.invoice],
      payments: cash2.payments,
    };
    const base2 = makeClose(f1b, closeArgs2);
    const short = makeClose(f1b, { ...closeArgs2, counted: base2.expectedCash - 1500 });
    expect(short.variance).toBe(-1500);
    const c2 = await pushOps(ctx.app, f1b.dev, [op('shift', 'close', short)]);
    expect(c2.results[0], JSON.stringify(c2)).toMatchObject({ status: 'applied' });

    // ── S3: branch 2, device P2: random sales, EXACT close ──
    f2 = await second(f1, b2, br.cashierId, br.floatingId);
    await openShift(ctx, f2);
    shiftIds.push(f2.shiftId);
    const s3 = await pushSales(f2, cat, 424203, 6);
    allSales.push(...s3.sales);
    const sp3 = s3.sales.map((s) => s.op.payload as SettlePayload);
    const close3 = makeClose(f2, {
      orders: sp3.map((s) => s.order),
      invoices: sp3.map((s) => s.invoice),
      payments: sp3.flatMap((s) => s.payments),
    });
    expect(close3.variance).toBe(0);
    const c3 = await pushOps(ctx.app, f2.dev, [op('shift', 'close', close3)]);
    expect(c3.results[0], JSON.stringify(c3)).toMatchObject({ status: 'applied' });

    // ── expenses: cash incl. VAT, cash no VAT, bank incl. VAT, branch 2 bank incl. VAT, deleted ──
    const A = f1.A;
    const mk = async (
      key: string,
      total: number,
      vatIncluded: boolean,
      paidFrom: string,
      branchId?: string,
    ) => {
      const res = await A.post('/expenses', {
        expenseDate: BUSINESS_DATE,
        accountId: await accountId(f1.tenant.tenantId, key),
        description: key,
        total,
        vatIncluded,
        paidFrom,
        ...(branchId ? { branchId } : {}),
      });
      expect(res.statusCode, res.body).toBe(201);
      return json(res).id as string;
    };
    await mk('exp_food_purchases', 11_500, true, 'cash');
    await mk('exp_rent', 20_000, false, 'cash');
    await mk('exp_utilities', 23_000, true, 'bank');
    await mk('exp_telecom', 5_750, true, 'bank', b2);
    deletedExpenseId = await mk('exp_marketing', 3_450, true, 'bank');
    expect((await A.del(`/expenses/${deletedExpenseId}`)).statusCode).toBe(204);

    // ── tenant Y: independent activity, must not leak into X ──
    fy = await createFixture(ctx, 'QAY');
    await openShift(ctx, fy);
    const catY = await createRandomCatalog(fy);
    await pushSales(fy, catY, 777001, 4);
    const ey = await fy.A.post('/expenses', {
      expenseDate: BUSINESS_DATE,
      accountId: await accountId(fy.tenant.tenantId, 'exp_rent'),
      description: 'Y rent',
      total: 9_999,
      vatIncluded: true,
      paidFrom: 'bank',
    });
    expect(ey.statusCode, ey.body).toBe(201);
  });

  const tbOf = async (token: string, extra = '') =>
    trialBalanceReportSchema.parse(
      (await get(`/reports/trial-balance?${RANGE}${extra}`, token)).json(),
    );
  const plOf = async (token: string, extra = '') =>
    profitLossReportSchema.parse(
      (await get(`/reports/profit-loss?${RANGE}${extra}`, token)).json(),
    );

  it('every entry of both tenants balances (sum debit = sum credit = entry total)', async () => {
    for (const tid of [f1.tenant.tenantId, fy.tenant.tenantId]) {
      const rows = await ctx.db
        .select({
          total: journalEntries.total,
          d: sql<number>`sum(${journalLines.debit})::bigint`.mapWith(Number),
          c: sql<number>`sum(${journalLines.credit})::bigint`.mapWith(Number),
        })
        .from(journalEntries)
        .innerJoin(journalLines, eq(journalLines.entryId, journalEntries.id))
        .where(eq(journalEntries.tenantId, tid))
        .groupBy(journalEntries.id, journalEntries.total);
      expect(rows.length).toBeGreaterThan(5);
      for (const r of rows) expect([r.d, r.c]).toEqual([r.total, r.total]);
    }
    // no orphan line: every line's tenant equals its entry's tenant
    const bad = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(sql`${journalLines.tenantId} <> ${journalEntries.tenantId}`);
    expect(bad[0]?.n).toBe(0);
  });

  it('posts the expected entry per source (3 shifts, 2 variances, refund, cash in/out, expenses + reversal)', async () => {
    const rows = await ctx.db
      .select({ t: journalEntries.sourceType, n: sql<number>`count(*)::int` })
      .from(journalEntries)
      .where(eq(journalEntries.tenantId, f1.tenant.tenantId))
      .groupBy(journalEntries.sourceType);
    expect(Object.fromEntries(rows.map((r) => [r.t, r.n]))).toEqual({
      sale: allSales.length + 2,
      refund: 1,
      cash_in: 1,
      cash_out: 1,
      shift_open: 3,
      shift_close: 3,
      shift_variance: 2,
      expense: 5,
      reversal: 1,
    });
  });

  it('trial balance balances for all branches and per branch; branches add up to the whole', async () => {
    const t = f1.ownerToken;
    const all = await tbOf(t);
    const b1 = await tbOf(t, `&branchId=${f1.tenant.branchId}`);
    const bb2 = await tbOf(t, `&branchId=${b2}`);
    for (const tb of [all, b1, bb2]) {
      expect(tb.balanced).toBe(true);
      expect(tb.totals.debit).toBe(tb.totals.credit);
      expect(tb.totals.closingDebit).toBe(tb.totals.closingCredit);
    }
    expect(b1.header.branchId).toBe(f1.tenant.branchId);
    expect(bb2.header.branchId).toBe(b2);
    expect(b1.totals.debit + bb2.totals.debit).toBe(all.totals.debit);
    for (const row of all.rows) {
      const x = b1.rows.find((r) => r.code === row.code);
      const y = bb2.rows.find((r) => r.code === row.code);
      expect((x?.debit ?? 0) + (y?.debit ?? 0), `debit ${row.code}`).toBe(row.debit);
      expect((x?.credit ?? 0) + (y?.credit ?? 0), `credit ${row.code}`).toBe(row.credit);
    }
    // every postable account row nets its own closing figure on exactly one side
    for (const r of all.rows) expect(r.closingDebit * r.closingCredit).toBe(0);
  });

  it('the POS drawer (cash_on_hand) nets to 0 per closed shift, per branch and overall', async () => {
    const t = f1.ownerToken;
    for (const extra of ['', `&branchId=${f1.tenant.branchId}`, `&branchId=${b2}`]) {
      const tb = await tbOf(t, extra);
      expect(tb.rows.find((r) => r.code === '1101')?.closingBalance ?? 0, extra).toBe(0);
    }
    const drawer = await accountId(f1.tenant.tenantId, 'cash_on_hand');
    const lines = await ctx.db
      .select({
        type: journalEntries.sourceType,
        sourceId: journalEntries.sourceId,
        net: sql<number>`(${journalLines.debit} - ${journalLines.credit})::bigint`.mapWith(Number),
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(
        and(eq(journalEntries.tenantId, f1.tenant.tenantId), eq(journalLines.accountId, drawer)),
      );
    const inv = await ctx.db
      .select({ id: invoices.id, shiftId: invoices.shiftId })
      .from(invoices)
      .where(eq(invoices.tenantId, f1.tenant.tenantId));
    const mov = await ctx.db
      .select({ id: cashMovements.id, shiftId: cashMovements.shiftId })
      .from(cashMovements)
      .where(eq(cashMovements.tenantId, f1.tenant.tenantId));
    const shiftOf = new Map<string, string>([
      ...inv.map((i) => [i.id, i.shiftId] as [string, string]),
      ...mov.map((m) => [m.id, m.shiftId] as [string, string]),
      ...shiftIds.map((s) => [s, s] as [string, string]),
    ]);
    const perShift = new Map<string, number>();
    for (const l of lines) {
      const sid = shiftOf.get(l.sourceId);
      expect(sid, `${l.type} ${l.sourceId} maps to a shift`).toBeTruthy();
      perShift.set(sid!, (perShift.get(sid!) ?? 0) + l.net);
    }
    expect([...perShift.keys()].sort()).toEqual([...shiftIds].sort());
    for (const [sid, net] of perShift) expect(net, `shift ${sid}`).toBe(0);
    const st = await ctx.db.select().from(shifts).where(inArray(shifts.id, shiftIds));
    expect(st.map((s) => s.variance).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([-1500, 0, 300]);
  });

  it('each sale posts the APPLIED payments per method (change never posts); a 100 % discount posts revenue vs discount only', async () => {
    const t = f1.tenant.tenantId;
    const drawer = await accountId(t, 'cash_on_hand');
    const card = await accountId(t, 'card_clearing');
    const rev = await accountId(t, 'sales_revenue');
    const disc = await accountId(t, 'sales_discounts');
    const entries = await ctx.db
      .select({ id: journalEntries.id, sourceId: journalEntries.sourceId })
      .from(journalEntries)
      .where(and(eq(journalEntries.tenantId, t), eq(journalEntries.sourceType, 'sale')));
    let sawMixed = false;
    let sawChange = false;
    let sawCard = false;
    for (const e of entries) {
      const ls = await ctx.db.select().from(journalLines).where(eq(journalLines.entryId, e.id));
      const pays = await ctx.db
        .select()
        .from(payments)
        .where(and(eq(payments.invoiceId, e.sourceId), eq(payments.kind, 'payment')));
      const cash = sumBy(
        pays.filter((p) => p.method === 'cash'),
        (p) => p.amount,
      );
      const cd = sumBy(
        pays.filter((p) => p.method === 'card'),
        (p) => p.amount,
      );
      expect(
        sumBy(
          ls.filter((l) => l.accountId === drawer),
          (l) => l.debit,
        ),
        e.sourceId,
      ).toBe(cash);
      expect(
        sumBy(
          ls.filter((l) => l.accountId === card),
          (l) => l.debit,
        ),
      ).toBe(cd);
      if (cash > 0 && cd > 0) sawMixed = true;
      if (cd > 0) sawCard = true;
      if (pays.some((p) => (p.changeGiven ?? 0) > 0)) sawChange = true;
      if (e.sourceId === zeroInvoiceId) {
        expect(pays).toHaveLength(0);
        const r = ls.find((l) => l.accountId === rev);
        const dd = ls.find((l) => l.accountId === disc);
        expect(r?.credit).toBe(2783); // 3200 gross - 417 VAT
        expect(dd?.debit).toBe(2783);
        expect(ls.every((l) => l.accountId === rev || l.accountId === disc)).toBe(true);
      }
    }
    expect(sawMixed, 'a mixed-tender sale exists in the seeded day').toBe(true);
    expect(sawChange, 'a cash sale with change exists').toBe(true);
    expect(sawCard, 'a card sale exists').toBe(true);
  });

  it('P&L: net = revenue - returns - discounts - expenses, all branches and per branch', async () => {
    const t = f1.tenant.tenantId;
    const inv = await ctx.db.select().from(invoices).where(eq(invoices.tenantId, t));
    const simple = inv.filter((i) => i.type === 'simplified');
    const credit = inv.filter((i) => i.type === 'credit_note');
    const exp = (await ctx.db.select().from(expenses).where(eq(expenses.tenantId, t))).filter(
      (e) => !e.deletedAt,
    );
    const st = await ctx.db.select().from(shifts).where(inArray(shifts.id, shiftIds));
    const overShort = -sumBy(st, (s) => s.variance ?? 0); // expense (a loss) when positive
    expect(overShort).toBe(1200);

    const pl = await plOf(f1.ownerToken);
    const code = (c: string) => pl.revenue.find((r) => r.code === c)?.amount ?? 0;
    // revenue lines: gross ex VAT, discounts (contra), returns (contra)
    expect(code('4101') + code('4102')).toBe(sumBy(simple, (i) => i.netTotal));
    expect(code('4103')).toBe(-sumBy(credit, (i) => i.netTotal));
    expect(code('4102')).toBeLessThan(0);
    expect(pl.netRevenue).toBe(code('4101') + code('4102') + code('4103'));
    const expNet = sumBy(exp, (e) => e.netAmount);
    expect(pl.netProfit).toBe(
      sumBy(simple, (i) => i.netTotal) - sumBy(credit, (i) => i.netTotal) - expNet - overShort,
    );
    expect(pl.netProfit).toBe(
      pl.netRevenue - pl.totalCostOfSales - pl.totalOperatingExpenses - pl.totalOtherExpenses,
    );
    expect(pl.totalCostOfSales).toBe(10_000); // food 11 500 incl. VAT
    expect(pl.totalOtherExpenses).toBe(overShort);

    const p1 = await plOf(f1.ownerToken, `&branchId=${f1.tenant.branchId}`);
    const p2 = await plOf(f1.ownerToken, `&branchId=${b2}`);
    expect(p1.netProfit + p2.netProfit).toBe(pl.netProfit);
    expect(p1.netRevenue + p2.netRevenue).toBe(pl.netRevenue);
    // branch 2: only its sales, its telecom expense (5 000 net) and no variance
    expect(p2.totalOperatingExpenses).toBe(5_000);
    expect(p2.totalOtherExpenses).toBe(0);
  });

  it('deleting an expense reverses its entry: net zero, same date, tied to the original', async () => {
    const t = f1.tenant.tenantId;
    const es = await ctx.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.tenantId, t), eq(journalEntries.sourceId, deletedExpenseId)));
    expect(es.map((e) => e.sourceType).sort()).toEqual(['expense', 'reversal']);
    const orig = es.find((e) => e.sourceType === 'expense')!;
    const rev = es.find((e) => e.sourceType === 'reversal')!;
    expect(rev.reversesEntryId).toBe(orig.id);
    expect(rev.entryDate).toBe(orig.entryDate);
    const ls = await ctx.db
      .select({
        a: journalLines.accountId,
        n: sql<number>`sum(${journalLines.debit} - ${journalLines.credit})::bigint`.mapWith(Number),
      })
      .from(journalLines)
      .where(inArray(journalLines.entryId, [orig.id, rev.id]))
      .groupBy(journalLines.accountId);
    expect(ls.length).toBeGreaterThan(0);
    for (const l of ls) expect(l.n).toBe(0);
  });

  it('VAT return per scope = the documents; output VAT and input VAT agree with the journal', async () => {
    const t = f1.tenant.tenantId;
    const vatOf = async (extra = '') =>
      vatReturnReportSchema.parse(
        (await get(`/reports/vat-return?${RANGE}${extra}`, f1.ownerToken)).json(),
      );
    const inv = await ctx.db.select().from(invoices).where(eq(invoices.tenantId, t));
    const exp = (await ctx.db.select().from(expenses).where(eq(expenses.tenantId, t))).filter(
      (e) => !e.deletedAt,
    );
    for (const [extra, branch] of [
      ['', null],
      [`&branchId=${f1.tenant.branchId}`, f1.tenant.branchId],
      [`&branchId=${b2}`, b2],
    ] as const) {
      const v = await vatOf(extra);
      const i = inv.filter((x) => !branch || x.branchId === branch);
      const e = exp.filter((x) => !branch || x.branchId === branch);
      const simple = i.filter((x) => x.type === 'simplified');
      const credit = i.filter((x) => x.type === 'credit_note');
      expect(v.sales.vat, extra).toBe(sumBy(simple, (x) => x.vatTotal));
      expect(v.creditNotes.vat).toBe(sumBy(credit, (x) => x.vatTotal));
      expect(v.outputVat.vat).toBe(
        sumBy(simple, (x) => x.vatTotal) - sumBy(credit, (x) => x.vatTotal),
      );
      expect(v.purchases.vat).toBe(sumBy(e, (x) => x.vatAmount));
      expect(v.purchases.count).toBe(e.filter((x) => x.vatAmount > 0).length);
      expect(v.nonVatPurchases.count).toBe(e.filter((x) => x.vatAmount === 0).length);
      expect(v.netVatDue).toBe(v.outputVat.vat - v.purchases.vat);
      const tb = await tbOf(f1.ownerToken, extra);
      const out = tb.rows.find((r) => r.code === '2101');
      const inp = tb.rows.find((r) => r.code === '1105');
      expect((out?.credit ?? 0) - (out?.debit ?? 0), `vat_output ${extra}`).toBe(v.outputVat.vat);
      expect((inp?.debit ?? 0) - (inp?.credit ?? 0), `vat_input ${extra}`).toBe(v.purchases.vat);
    }
  });

  it('tenant Y sees exactly its own books; X is unchanged by Y', async () => {
    const yTok = (await loginOwner(ctx.app, fy.tenant)).token;
    const xTb = await tbOf(f1.ownerToken);
    const yTb = await tbOf(yTok);
    expect(yTb.balanced).toBe(true);
    yTotalDebit = yTb.totals.debit;
    // Y totals come from Y's own rows
    const [yd] = await ctx.db
      .select({ d: sql<number>`sum(${journalLines.debit})::bigint`.mapWith(Number) })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(
        and(
          eq(journalEntries.tenantId, fy.tenant.tenantId),
          sql`${journalEntries.entryDate} between '2026-11-01' and '2026-11-30'`,
        ),
      );
    expect(yTb.totals.debit).toBe(yd?.d);
    const [xd] = await ctx.db
      .select({ d: sql<number>`sum(${journalLines.debit})::bigint`.mapWith(Number) })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(
        and(
          eq(journalEntries.tenantId, f1.tenant.tenantId),
          sql`${journalEntries.entryDate} between '2026-11-01' and '2026-11-30'`,
        ),
      );
    expect(xTb.totals.debit).toBe(xd?.d);
    expect(xTb.totals.debit).not.toBe(yTb.totals.debit);
    // journals are disjoint
    const jx = (await get(`/reports/journal?${RANGE}&limit=100`, f1.ownerToken)).json() as {
      items: { id: string; branchId: string }[];
    };
    const jy = (await get(`/reports/journal?${RANGE}&limit=100`, yTok)).json() as {
      items: { id: string; branchId: string }[];
    };
    const ids = new Set(jx.items.map((e) => e.id));
    expect(jy.items.length).toBeGreaterThan(0);
    for (const e of jy.items) {
      expect(ids.has(e.id)).toBe(false);
      expect(e.branchId).toBe(fy.tenant.branchId);
    }
    for (const e of jx.items) expect([f1.tenant.branchId, b2]).toContain(e.branchId);
    // Y cannot reach X's branch or expenses
    expect((await get(`/reports/vat-return?${RANGE}&branchId=${b2}`, yTok)).statusCode).toBe(404);
    expect((await get(`/reports/trial-balance?${RANGE}&branchId=${b2}`, yTok)).statusCode).toBe(
      404,
    );
    expect(
      (await get(`/reports/profit-loss?${RANGE}&branchId=${f1.tenant.branchId}`, yTok)).statusCode,
    ).toBe(404);
    const xExp = (await get('/expenses', f1.ownerToken)).json() as { items: { id: string }[] };
    expect(xExp.items.length).toBe(4);
    for (const e of xExp.items) {
      expect((await get(`/expenses/${e.id}`, yTok)).statusCode).toBe(404);
      expect((await client(ctx.app, yTok).del(`/expenses/${e.id}`)).statusCode).toBe(404);
    }
    expect(yTotalDebit).toBeGreaterThan(0);
    // X's expenses are intact after Y's delete attempts
    const live = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(expenses)
      .where(and(eq(expenses.tenantId, f1.tenant.tenantId), sql`${expenses.deletedAt} is null`));
    expect(live[0]?.n).toBe(4);
  });

  it('manager bound to branch 1 never sees or deletes a branch 2 expense; a branch-less manager sees both', async () => {
    const b1Mgr = forgeJwt(
      claimsFor(f1.tenant, { sub: f1.managerId, role: 'manager', bid: f1.tenant.branchId }),
    );
    const wide = forgeJwt(claimsFor(f1.tenant, { sub: f1.managerId, role: 'manager', bid: null }));
    const all = (await get('/expenses', f1.ownerToken)).json() as {
      items: { id: string; branchId: string }[];
    };
    const other = all.items.find((e) => e.branchId === b2)!;
    expect(other).toBeTruthy();
    expect((await get(`/expenses/${other.id}`, b1Mgr)).statusCode).toBe(404);
    expect((await client(ctx.app, b1Mgr).del(`/expenses/${other.id}`)).statusCode).toBe(404);
    const mine = (await get('/expenses', b1Mgr)).json() as { items: { branchId: string }[] };
    expect(mine.items.length).toBe(3);
    expect(mine.items.every((e) => e.branchId === f1.tenant.branchId)).toBe(true);
    expect(((await get('/expenses', wide)).json() as { items: unknown[] }).items.length).toBe(4);
    // bound manager's VAT return and dashboard are the branch's own
    const v = vatReturnReportSchema.parse(
      (await get(`/reports/vat-return?${RANGE}`, b1Mgr)).json(),
    );
    const own = vatReturnReportSchema.parse(
      (
        await get(`/reports/vat-return?${RANGE}&branchId=${f1.tenant.branchId}`, f1.ownerToken)
      ).json(),
    );
    expect(v.sales).toEqual(own.sales);
    expect(v.purchases).toEqual(own.purchases);
    const dash = dashboardSummarySchema.parse((await get('/dashboard/summary', b1Mgr)).json());
    expect(dash.branchId).toBe(f1.tenant.branchId);
  });
});

// ───────────────────────────── 2. VAT return vs documents, date boundaries ─────────────────────────────

describe('VAT return: documents, date boundaries inclusive, deleted excluded, branch filter', () => {
  let f: Fixture;
  let b2 = '';
  const D17 = '2026-11-17';
  const D18 = '2026-11-18';
  const D19 = '2026-11-19';

  beforeAll(async () => {
    f = await createFixture(ctx, 'VB');
    b2 = (await addBranch(ctx.db, f.tenant)).branchId;
    await openShift(ctx, f);
    const cat = await createRandomCatalog(f);
    const { sales, chain } = await pushSales(f, cat, 99001, 4);
    const refund = makeRefund(
      f,
      sales[1]!.op.payload as unknown as ReturnType<typeof makeSettle>,
      5,
      { previousHash: chain.lastHash },
    );
    expect(
      (await pushOps(ctx.app, f.dev, [op('order', 'refund', refund)])).results[0]?.status,
    ).toBe('applied');
    // move the documents to three different business dates (the hash does not cover it after sync)
    const date = new Map<string, string>([
      [sales[0]!.invoiceId, D17],
      [sales[1]!.invoiceId, D18],
      [sales[2]!.invoiceId, D18],
      [sales[3]!.invoiceId, D19],
      [refund.invoice.id, D19], // the credit note subtracts on ITS date, not the original's
    ]);
    for (const [id, d] of date)
      await ctx.db.update(invoices).set({ businessDate: d }).where(eq(invoices.id, id));
    // expenses on each day (+ one deleted on D18, + one in branch 2 on D18)
    const rent = await accountId(f.tenant.tenantId, 'exp_rent');
    const mk = async (d: string, total: number, vat: boolean, branchId?: string) => {
      const r = await f.A.post('/expenses', {
        expenseDate: d,
        accountId: rent,
        description: `e ${d}`,
        total,
        vatIncluded: vat,
        paidFrom: 'bank',
        ...(branchId ? { branchId } : {}),
      });
      expect(r.statusCode, r.body).toBe(201);
      return json(r).id as string;
    };
    await mk(D17, 11_500, true);
    await mk(D18, 23_000, true);
    await mk(D19, 5_750, true);
    await mk(D19, 4_000, false);
    await mk(D18, 11_500, true, b2);
    const gone = await mk(D18, 99_999, true);
    expect((await f.A.del(`/expenses/${gone}`)).statusCode).toBe(204);
  });

  const expected = async (from: string, to: string, branch: string | null) => {
    const inv = (
      await ctx.db.select().from(invoices).where(eq(invoices.tenantId, f.tenant.tenantId))
    ).filter(
      (i) => i.businessDate >= from && i.businessDate <= to && (!branch || i.branchId === branch),
    );
    const exp = (
      await ctx.db.select().from(expenses).where(eq(expenses.tenantId, f.tenant.tenantId))
    ).filter(
      (e) =>
        !e.deletedAt &&
        e.expenseDate >= from &&
        e.expenseDate <= to &&
        (!branch || e.branchId === branch),
    );
    const s = inv.filter((i) => i.type === 'simplified');
    const c = inv.filter((i) => i.type === 'credit_note');
    return {
      outVat: sumBy(s, (i) => i.vatTotal) - sumBy(c, (i) => i.vatTotal),
      sales: s.length,
      credits: c.length,
      inVat: sumBy(exp, (e) => e.vatAmount),
      purchases: exp.filter((e) => e.vatAmount > 0).length,
      nonVat: exp.filter((e) => e.vatAmount === 0).length,
    };
  };

  const ranges: [string, string][] = [
    [D17, D17],
    [D18, D18],
    [D19, D19],
    [D17, D18],
    [D18, D19],
    [D17, D19],
    ['2026-11-16', '2026-11-16'],
    ['2026-11-20', '2026-11-20'],
  ];

  it.each(ranges)(
    'range %s..%s equals the documents (inclusive on both ends)',
    async (from, to) => {
      for (const branch of [null, f.tenant.branchId, b2]) {
        const v = vatReturnReportSchema.parse(
          (
            await get(
              `/reports/vat-return?from=${from}&to=${to}${branch ? `&branchId=${branch}` : ''}`,
              f.ownerToken,
            )
          ).json(),
        );
        const e = await expected(from, to, branch);
        const label = `${from}..${to} branch=${branch}`;
        expect(v.outputVat.vat, label).toBe(e.outVat);
        expect([v.sales.count, v.creditNotes.count], label).toEqual([e.sales, e.credits]);
        expect(v.purchases.vat, label).toBe(e.inVat);
        expect([v.purchases.count, v.nonVatPurchases.count], label).toEqual([
          e.purchases,
          e.nonVat,
        ]);
        expect(v.netVatDue).toBe(e.outVat - e.inVat);
      }
    },
  );

  it('the days are not blended: D17 has 1 sale and no credit note, D19 has the credit note', async () => {
    const at = async (d: string) =>
      vatReturnReportSchema.parse(
        (await get(`/reports/vat-return?from=${d}&to=${d}`, f.ownerToken)).json(),
      );
    expect((await at(D17)).sales.count).toBe(1);
    expect((await at(D17)).creditNotes.count).toBe(0);
    expect((await at(D18)).sales.count).toBe(2);
    expect((await at(D18)).creditNotes.count).toBe(0);
    expect((await at(D19)).creditNotes.count).toBe(1);
    // deleted expense (99 999) never appears; D18 input VAT = 23 000 and branch 2's 11 500 only
    expect((await at(D18)).purchases.vat).toBe(3_000 + 1_500);
  });

  it('P&L / trial balance use the journal entry date with the same inclusive boundaries', async () => {
    const pl = async (from: string, to: string) =>
      profitLossReportSchema.parse(
        (await get(`/reports/profit-loss?from=${from}&to=${to}`, f.ownerToken)).json(),
      );
    // rent net per day: D17 10 000; D18 20 000 + branch 2 10 000 (the deleted one nets to 0); D19 5 000 + 4 000
    expect((await pl(D17, D17)).totalOperatingExpenses).toBe(10_000);
    expect((await pl(D18, D18)).totalOperatingExpenses).toBe(30_000);
    expect((await pl(D19, D19)).totalOperatingExpenses).toBe(9_000);
    expect((await pl(D17, D19)).totalOperatingExpenses).toBe(49_000);
    expect((await pl('2026-11-16', '2026-11-16')).totalOperatingExpenses).toBe(0);
    const tb = trialBalanceReportSchema.parse(
      (await get(`/reports/trial-balance?from=${D19}&to=${D19}`, f.ownerToken)).json(),
    );
    expect(tb.balanced).toBe(true);
    const bank = tb.rows.find((r) => r.code === '1104');
    expect(bank?.openingBalance).toBe(-(11_500 + 23_000 + 11_500 + 99_999 - 99_999));
  });
});

// ───────────────────────────── 3. idempotency + posting failure ─────────────────────────────

describe('posting idempotency and POSTING_FAILED recovery', () => {
  const entriesOf = async (tenantId: string, sourceId: string) =>
    ctx.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.sourceId, sourceId)));

  it('concurrent pushes of the same op, and of the same document under new op ids, post exactly once', async () => {
    const f = await createFixture(ctx, 'IDEM');
    await openShift(ctx, f);
    const cat = await createRandomCatalog(f);
    const s = buildRandomSale(rng(5), f, cat, f.dev, f.shiftId, EMPTY_CHAIN, 1);
    const [a, b] = await Promise.all([
      pushOps(ctx.app, f.dev, [s.op]),
      pushOps(ctx.app, f.dev, [s.op]),
    ]);
    const statuses = [a.results[0]?.status, b.results[0]?.status].sort();
    expect(statuses).toEqual(['applied', 'duplicate']);
    expect(await entriesOf(f.tenant.tenantId, s.invoiceId)).toHaveLength(1);
    // same document, brand-new op ids, concurrently
    const again = [op('order', 'settle', s.op.payload), op('order', 'settle', s.op.payload)];
    const rs = await Promise.all(again.map((o) => pushOps(ctx.app, f.dev, [o])));
    for (const r of rs) expect(r.results[0]?.status).not.toBe('applied');
    expect(await entriesOf(f.tenant.tenantId, s.invoiceId)).toHaveLength(1);
    const lines = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(eq(journalEntries.sourceId, s.invoiceId));
    const one = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalLines)
      .where(eq(journalLines.entryId, (await entriesOf(f.tenant.tenantId, s.invoiceId))[0]!.id));
    expect(lines[0]?.n).toBe(one[0]?.n);
    // refund and close pushed twice also post once
    const refund = makeRefund(f, s.op.payload as unknown as ReturnType<typeof makeSettle>, 2, {
      previousHash: s.nextChain.lastHash,
    });
    for (let i = 0; i < 2; i++) await pushOps(ctx.app, f.dev, [op('order', 'refund', refund)]);
    expect(await entriesOf(f.tenant.tenantId, refund.invoice.id)).toHaveLength(1);
    const cash = makeCash(f, { type: 'in', amount: 700 });
    for (let i = 0; i < 3; i++)
      await pushOps(ctx.app, f.dev, [op('cash_movement', 'create', cash)]);
    expect(await entriesOf(f.tenant.tenantId, cash.id)).toHaveLength(1);
  });

  it('a missing account: the sale is still applied with POSTING_FAILED, backfill posts it later, a second run posts 0', async () => {
    const f = await createFixture(ctx, 'PF');
    await openShift(ctx, f);
    const cat = await createRandomCatalog(f);
    const rev = await accountId(f.tenant.tenantId, 'sales_revenue');
    await ctx.db.update(accounts).set({ deletedAt: new Date() }).where(eq(accounts.id, rev));
    const s = buildRandomSale(rng(11), f, cat, f.dev, f.shiftId, EMPTY_CHAIN, 1);
    const res = await pushOps(ctx.app, f.dev, [s.op]);
    expect(res.results[0]?.status).toBe('applied');
    const [row] = await ctx.db.select().from(syncOps).where(eq(syncOps.opId, s.op.opId));
    const warnings =
      (row?.result as { warnings?: { code: string; detail?: string }[] } | null)?.warnings ?? [];
    expect(warnings.find((w) => w.code === 'POSTING_FAILED')).toMatchObject({
      detail: 'ACCOUNT_MISSING',
    });
    // the sale itself is fully applied, nothing half-posted
    const [inv] = await ctx.db.select().from(invoices).where(eq(invoices.id, s.invoiceId));
    expect(inv?.type).toBe('simplified');
    expect(
      (await ctx.db.select().from(payments).where(eq(payments.invoiceId, s.invoiceId))).length,
    ).toBeGreaterThan(0);
    expect(await entriesOf(f.tenant.tenantId, s.invoiceId)).toHaveLength(0);
    // backfill while the account is still missing: failed, no partial entry, no crash
    const stillBroken = await backfillPostings(ctx.db, { tenantId: f.tenant.tenantId });
    expect(stillBroken.failed).toBeGreaterThanOrEqual(1);
    expect(await entriesOf(f.tenant.tenantId, s.invoiceId)).toHaveLength(0);
  });

  it('after the chart is restored, backfill posts the sale once; scope is the tenant only', async () => {
    const f = await createFixture(ctx, 'PF2');
    const other = await createFixture(ctx, 'PF3');
    await openShift(ctx, f);
    await openShift(ctx, other);
    const cat = await createRandomCatalog(f);
    const catO = await createRandomCatalog(other);
    for (const t of [f, other]) {
      const rev = await accountId(t.tenant.tenantId, 'sales_revenue');
      await ctx.db.update(accounts).set({ deletedAt: new Date() }).where(eq(accounts.id, rev));
    }
    const s = buildRandomSale(rng(12), f, cat, f.dev, f.shiftId, EMPTY_CHAIN, 1);
    const so = buildRandomSale(rng(13), other, catO, other.dev, other.shiftId, EMPTY_CHAIN, 1);
    await pushOps(ctx.app, f.dev, [s.op]);
    await pushOps(ctx.app, other.dev, [so.op]);
    // restore only f's account
    await ctx.db
      .update(accounts)
      .set({ deletedAt: null })
      .where(
        and(eq(accounts.tenantId, f.tenant.tenantId), eq(accounts.systemKey, 'sales_revenue')),
      );
    const r1 = await backfillPostings(ctx.db, { tenantId: f.tenant.tenantId });
    expect(r1).toMatchObject({ posted: 1, failed: 0 });
    expect(await entriesOf(f.tenant.tenantId, s.invoiceId)).toHaveLength(1);
    expect(await entriesOf(other.tenant.tenantId, so.invoiceId)).toHaveLength(0); // other tenant untouched
    expect(await backfillPostings(ctx.db, { tenantId: f.tenant.tenantId })).toMatchObject({
      posted: 0,
      failed: 0,
    });
    const tb = trialBalanceReportSchema.parse(
      (await get(`/reports/trial-balance?${RANGE}`, f.ownerToken)).json(),
    );
    expect(tb.balanced).toBe(true);
    expect(tb.rows.find((r) => r.code === '4101')?.credit).toBeGreaterThan(0);
    // the restored sale shows in the VAT return
    const v = vatReturnReportSchema.parse(
      (await get(`/reports/vat-return?${RANGE}`, f.ownerToken)).json(),
    );
    expect(v.sales.count).toBe(1);
  });
});

// ───────────────────────────── 4. access matrix ─────────────────────────────

describe('M4 access: PIN sessions, roles, expired and tampered tokens on every M4 route', () => {
  it('every M4 route refuses PIN JWTs, cashier/kitchen, no token, expired and bad-signature tokens; writes change nothing', async () => {
    const f = await createFixture(ctx, 'ACC');
    const t = f.tenant;
    const pinFor = (role: string) =>
      forgeJwt(
        claimsFor(t, { sub: f.managerId, role, bid: t.branchId, amr: 'pin', did: f.dev.id }),
      );
    const owner = f.ownerToken;
    const rent = await accountId(t.tenantId, 'exp_rent');
    const [existing] = [
      json(
        await f.A.post('/expenses', {
          expenseDate: BUSINESS_DATE,
          accountId: rent,
          description: 'keep',
          total: 1_000,
          vatIncluded: false,
          paidFrom: 'cash',
        }),
      ).id as string,
    ];
    const expired = forgeJwt(claimsFor(t, { iat: 1, exp: 2 }));
    const badSig = forgeJwt(claimsFor(t), {
      secret: 'not-the-secret-not-the-secret-not-the-secret',
    });
    const bearerless = {
      cashier: forgeJwt(claimsFor(t, { sub: t.cashierId, role: 'cashier', bid: t.branchId })),
      kitchen: forgeJwt(claimsFor(t, { sub: t.kitchenId, role: 'kitchen', bid: t.branchId })),
    };
    const body = {
      expenseDate: BUSINESS_DATE,
      accountId: rent,
      description: 'blocked',
      total: 1_000,
      vatIncluded: false,
      paidFrom: 'cash',
    };
    const routes: { m: 'GET' | 'POST' | 'DELETE'; url: string; payload?: object }[] = [
      { m: 'GET', url: '/accounts' },
      { m: 'GET', url: '/expenses' },
      { m: 'GET', url: `/expenses/${existing}` },
      { m: 'POST', url: '/expenses', payload: body },
      { m: 'DELETE', url: `/expenses/${existing}` },
      { m: 'GET', url: '/reports/meta' },
      { m: 'GET', url: '/dashboard/summary' },
      ...[
        'sales-summary',
        'sales-by-item',
        'sales-by-category',
        'payment-methods',
        'vat-return',
        'journal',
        'trial-balance',
        'profit-loss',
      ].map((k) => ({ m: 'GET' as const, url: `/reports/${k}?${RANGE}` })),
    ];
    const call = (r: (typeof routes)[number], token?: string) =>
      ctx.app.inject({
        method: r.m,
        url: `/api/v1${r.url}`,
        ...(token ? { headers: bearer(token) } : {}),
        ...(r.payload ? { payload: r.payload } : {}),
      });
    for (const r of routes) {
      const label = `${r.m} ${r.url}`;
      expect((await call(r)).statusCode, `no token ${label}`).toBe(401);
      expect((await call(r, expired)).statusCode, `expired ${label}`).toBe(401);
      expect((await call(r, badSig)).statusCode, `bad signature ${label}`).toBe(401);
      for (const role of ['owner', 'admin', 'manager']) {
        const code = (await call(r, pinFor(role))).statusCode;
        expect([401, 403], `PIN ${role} ${label} -> ${code}`).toContain(code);
      }
      for (const [who, tok] of Object.entries(bearerless)) {
        const code = (await call(r, tok)).statusCode;
        expect([401, 403], `${who} ${label} -> ${code}`).toContain(code);
      }
    }
    // nothing was written or deleted by the refused calls
    const rows = await ctx.db.select().from(expenses).where(eq(expenses.tenantId, t.tenantId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.deletedAt).toBeNull();
    // the owner still reaches all of them
    for (const r of routes.filter((x) => x.m === 'GET')) {
      expect((await call(r, owner)).statusCode, r.url).toBe(200);
    }
  });
});
