import {
  accountsListSchema,
  businessDateOf,
  dashboardSummarySchema,
  expenseDtoSchema,
  expensesPageSchema,
  journalReportSchema,
  paymentMethodsReportSchema,
  profitLossReportSchema,
  salesByCategoryReportSchema,
  salesByItemReportSchema,
  salesSummaryReportSchema,
  trialBalanceReportSchema,
  vatReturnReportSchema,
  type InvoiceChainState,
  type InvoiceDto,
  type JournalReport,
  type OrderDto,
  type PaymentDto,
} from '@diyaf/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accounts,
  expenses,
  invoices,
  journalEntries,
  journalLines,
  payments,
  shifts,
} from '../src/db/schema';
import { backfillPostings } from '../src/scripts/backfill-postings';
import {
  addBranch,
  bearer,
  claimsFor,
  createTestApp,
  createTestTenant,
  forgeJwt,
  loginOwner,
  type TestCtx,
} from './helpers';
import { client, errOf, json } from './m1-helpers';
import {
  BUSINESS_DATE,
  createFixture,
  makeRefund,
  type makeSettle,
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
} from './m2-random-sales';
import { makeCash, makeClose } from './m3-helpers';

/*
 * M4.2: server accounting. A realistic day (open, cash/card/mixed sales, refund, cash in/out, close
 * with variance, expenses, one deleted) is pushed through the real push handlers and API, then the
 * journal, the reports and the dashboard are checked against each other and against the rows.
 */
let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});

const RANGE = 'from=2026-11-01&to=2026-11-30';
const SEED = 20261120;
const N_SALES = 12;
const VARIANCE = -700;

type SettlePayload = {
  order: OrderDto;
  lines: ReturnType<typeof makeSettle>['lines'];
  payments: PaymentDto[];
  invoice: InvoiceDto;
};

const sumBy = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

async function accountId(tenantId: string, key: string): Promise<string> {
  const [a] = await ctx.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.systemKey, key)));
  if (!a) throw new Error(`account ${key} missing`);
  return a.id;
}

describe('a realistic day', () => {
  let f: Fixture;
  let A: ReturnType<typeof client>;
  let sales: BuiltSale[];
  const expenseIds: string[] = [];
  let deletedExpenseId = '';
  let refundInvoiceId = '';
  let otherBranchId = '';

  beforeAll(async () => {
    f = await createFixture(ctx, 'M4');
    A = client(ctx.app, f.ownerToken);
    await openShift(ctx, f);
    const cat = await createRandomCatalog(f);
    const r = rng(SEED);
    let chain: InvoiceChainState = EMPTY_CHAIN;
    sales = [];
    for (let i = 0; i < N_SALES; i++) {
      const s = buildRandomSale(r, f, cat, f.dev, f.shiftId, chain, i + 1);
      chain = s.nextChain;
      sales.push(s);
    }
    for (const s of sales) {
      const res = await pushOps(ctx.app, f.dev, [s.op]);
      expect(res.results[0], JSON.stringify(res)).toMatchObject({ status: 'applied' });
    }

    // refund the first sale (credit note 13 on the same chain)
    const first = sales[0]!.op.payload as SettlePayload;
    const refund = makeRefund(f, first as unknown as ReturnType<typeof makeSettle>, N_SALES + 1, {
      previousHash: chain.lastHash,
    });
    refundInvoiceId = refund.invoice.id;
    const rr = await pushOps(ctx.app, f.dev, [op('order', 'refund', refund)]);
    expect(rr.results[0], JSON.stringify(rr)).toMatchObject({ status: 'applied' });

    // cash in / out
    const cashIn = makeCash(f, { type: 'in', amount: 2500 });
    const cashOut = makeCash(f, { type: 'out', amount: 1000 });
    const cr = await pushOps(ctx.app, f.dev, [
      op('cash_movement', 'create', cashIn),
      op('cash_movement', 'create', cashOut),
    ]);
    expect(cr.results.map((x) => x.status)).toEqual(['applied', 'applied']);

    // close with a variance of -7.00 (expected comes from the device's own records)
    const settles = sales.map((s) => s.op.payload as SettlePayload);
    const close = makeClose(f, {
      movements: [cashIn, cashOut],
      orders: settles.map((s) => s.order),
      invoices: [...settles.map((s) => s.invoice), refund.invoice],
      payments: [...settles.flatMap((s) => s.payments), ...refund.payments],
    });
    const counted = close.expectedCash + VARIANCE;
    const withVariance = makeClose(f, {
      movements: [cashIn, cashOut],
      orders: settles.map((s) => s.order),
      invoices: [...settles.map((s) => s.invoice), refund.invoice],
      payments: [...settles.flatMap((s) => s.payments), ...refund.payments],
      counted,
    });
    expect(withVariance.variance).toBe(VARIANCE);
    const cl = await pushOps(ctx.app, f.dev, [op('shift', 'close', withVariance)]);
    expect(cl.results[0], JSON.stringify(cl)).toMatchObject({ status: 'applied' });

    // expenses (online): cash incl. VAT, bank without VAT, bank incl. VAT (deleted afterwards)
    const food = await accountId(f.tenant.tenantId, 'exp_food_purchases');
    const rent = await accountId(f.tenant.tenantId, 'exp_rent');
    const util = await accountId(f.tenant.tenantId, 'exp_utilities');
    const mk = async (body: Record<string, unknown>) => {
      const res = await A.post('/expenses', body);
      expect(res.statusCode, res.body).toBe(201);
      const dto = expenseDtoSchema.parse(res.json());
      expenseIds.push(dto.id);
      return dto;
    };
    await mk({
      expenseDate: BUSINESS_DATE,
      accountId: food,
      description: 'food',
      total: 11_500,
      vatIncluded: true,
      paidFrom: 'cash',
    });
    await mk({
      expenseDate: BUSINESS_DATE,
      accountId: rent,
      description: 'rent',
      total: 50_000,
      vatIncluded: false,
      paidFrom: 'bank',
    });
    const util1 = await mk({
      expenseDate: BUSINESS_DATE,
      accountId: util,
      description: 'electricity',
      total: 23_000,
      vatIncluded: true,
      paidFrom: 'bank',
    });
    deletedExpenseId = util1.id;
    expect((await A.del(`/expenses/${util1.id}`)).statusCode).toBe(204);
    otherBranchId = (await addBranch(ctx.db, f.tenant)).branchId;
  });

  const get = async (url: string, token = f.ownerToken) =>
    ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: bearer(token) });

  it('posts one entry per source: counts by source type', async () => {
    const rows = await ctx.db
      .select({ t: journalEntries.sourceType, n: sql<number>`count(*)::int` })
      .from(journalEntries)
      .where(eq(journalEntries.tenantId, f.tenant.tenantId))
      .groupBy(journalEntries.sourceType);
    const by = Object.fromEntries(rows.map((r) => [r.t, r.n]));
    // sales with a zero total have no payments but still post (discount = revenue); none expected here
    expect(by).toMatchObject({
      sale: N_SALES,
      refund: 1,
      cash_in: 1,
      cash_out: 1,
      shift_open: 1,
      shift_close: 1,
      shift_variance: 1,
      expense: 3,
      reversal: 1,
    });
  });

  it('every entry balances and has a positive total', async () => {
    const rows = await ctx.db
      .select({
        id: journalEntries.id,
        total: journalEntries.total,
        d: sql<number>`sum(${journalLines.debit})::bigint`.mapWith(Number),
        c: sql<number>`sum(${journalLines.credit})::bigint`.mapWith(Number),
      })
      .from(journalEntries)
      .innerJoin(journalLines, eq(journalLines.entryId, journalEntries.id))
      .where(eq(journalEntries.tenantId, f.tenant.tenantId))
      .groupBy(journalEntries.id, journalEntries.total);
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) {
      expect(r.d).toBe(r.c);
      expect(r.d).toBe(r.total);
      expect(r.total).toBeGreaterThan(0);
    }
  });

  it('trial balance balances; the drawer nets to zero after the close', async () => {
    const res = await get(`/reports/trial-balance?${RANGE}`);
    expect(res.statusCode, res.body).toBe(200);
    const tb = trialBalanceReportSchema.parse(res.json());
    expect(tb.balanced).toBe(true);
    expect(tb.totals.debit).toBe(tb.totals.credit);
    expect(tb.totals.closingDebit).toBe(tb.totals.closingCredit);
    expect(tb.header).toMatchObject({ branchId: null, from: '2026-11-01', currency: 'SAR' });
    const drawer = tb.rows.find((r) => r.code === '1101');
    expect(drawer?.closingBalance ?? 0).toBe(0);
    const overShort = tb.rows.find((r) => r.code === '5901');
    expect(overShort?.closingBalance).toBe(-VARIANCE);
    // a window after the data has all of it as opening balance and still balances
    const later = trialBalanceReportSchema.parse(
      (await get('/reports/trial-balance?from=2026-12-01&to=2026-12-31')).json(),
    );
    expect(later.balanced).toBe(true);
    expect(later.totals.debit).toBe(0);
    // accounts whose opening balance nets to zero (the drawer) are omitted, the rest carry over
    expect(later.rows.length).toBeGreaterThan(5);
    expect(later.rows.length).toBeLessThanOrEqual(tb.rows.length);
  });

  it('VAT return equals the sums of the invoices and expenses rows and the journal movements', async () => {
    const vat = vatReturnReportSchema.parse((await get(`/reports/vat-return?${RANGE}`)).json());
    const inv = await ctx.db
      .select()
      .from(invoices)
      .where(eq(invoices.tenantId, f.tenant.tenantId));
    const simple = inv.filter((i) => i.type === 'simplified');
    const credit = inv.filter((i) => i.type === 'credit_note');
    expect(vat.sales).toEqual({
      count: simple.length,
      amount: sumBy(simple, (i) => i.netTotal),
      vat: sumBy(simple, (i) => i.vatTotal),
    });
    expect(vat.creditNotes).toEqual({
      count: credit.length,
      amount: sumBy(credit, (i) => i.netTotal),
      vat: sumBy(credit, (i) => i.vatTotal),
    });
    expect(vat.outputVat.vat).toBe(vat.sales.vat - vat.creditNotes.vat);
    const live = (
      await ctx.db.select().from(expenses).where(eq(expenses.tenantId, f.tenant.tenantId))
    ).filter((e) => !e.deletedAt);
    expect(live).toHaveLength(2);
    const withVat = live.filter((e) => e.vatAmount > 0);
    expect(vat.purchases).toEqual({
      count: withVat.length,
      amount: sumBy(withVat, (e) => e.netAmount),
      vat: sumBy(withVat, (e) => e.vatAmount),
    });
    expect(vat.nonVatPurchases).toEqual({ count: 1, amount: 50_000 });
    expect(vat.netVatDue).toBe(vat.outputVat.vat - vat.purchases.vat);

    const tb = trialBalanceReportSchema.parse(
      (await get(`/reports/trial-balance?${RANGE}`)).json(),
    );
    const out = tb.rows.find((r) => r.code === '2101');
    const inp = tb.rows.find((r) => r.code === '1105');
    expect((out?.credit ?? 0) - (out?.debit ?? 0)).toBe(vat.outputVat.vat);
    expect((inp?.debit ?? 0) - (inp?.credit ?? 0)).toBe(vat.purchases.vat);
  });

  it('report invariants: summary = by item = by category = payment methods; P&L = revenue movement', async () => {
    const sum = salesSummaryReportSchema.parse(
      (await get(`/reports/sales-summary?${RANGE}`)).json(),
    );
    const item = salesByItemReportSchema.parse(
      (await get(`/reports/sales-by-item?${RANGE}`)).json(),
    );
    const cat = salesByCategoryReportSchema.parse(
      (await get(`/reports/sales-by-category?${RANGE}`)).json(),
    );
    const pay = paymentMethodsReportSchema.parse(
      (await get(`/reports/payment-methods?${RANGE}`)).json(),
    );
    expect(sum.days).toHaveLength(30);
    expect(sum.totals.invoiceCount).toBe(N_SALES);
    expect(sum.totals.refundCount).toBe(1);
    const day = sum.days.find((d) => d.businessDate === BUSINESS_DATE);
    expect(day?.netSales).toBe(sum.totals.netSales);
    const sales = sales_total();
    expect(sum.totals.sales).toBe(sales);
    expect(item.totals.total).toBe(sum.totals.netSales);
    expect(sumBy(item.items, (i) => i.total)).toBe(sum.totals.netSales);
    expect(cat.totals.total).toBe(sum.totals.netSales);
    expect(sumBy(cat.categories, (c) => c.total)).toBe(sum.totals.netSales);
    expect(pay.totals.net).toBe(sum.totals.netSales);
    const [dbPay] = await ctx.db
      .select({ s: sql<number>`sum(${payments.amount})::bigint`.mapWith(Number) })
      .from(payments)
      .where(and(eq(payments.tenantId, f.tenant.tenantId), eq(payments.kind, 'payment')));
    expect(pay.totals.amount).toBe(dbPay?.s);

    const pl = profitLossReportSchema.parse((await get(`/reports/profit-loss?${RANGE}`)).json());
    const tb = trialBalanceReportSchema.parse(
      (await get(`/reports/trial-balance?${RANGE}`)).json(),
    );
    const revenueMovement = sumBy(
      tb.rows.filter((r) => r.type === 'revenue'),
      (r) => r.credit - r.debit,
    );
    expect(pl.netRevenue).toBe(revenueMovement);
    expect(pl.netRevenue).toBe(sum.totals.netExVat);
    expect(pl.netProfit).toBe(pl.grossProfit - pl.totalOperatingExpenses - pl.totalOtherExpenses);
    // food purchase (cost of sales), rent (operating), variance (other): the deleted one is gone
    expect(pl.totalCostOfSales).toBe(10_000);
    expect(pl.totalOperatingExpenses).toBe(50_000);
    expect(pl.totalOtherExpenses).toBe(-VARIANCE);
  });

  function sales_total(): number {
    return sumBy(sales, (s) => s.total);
  }

  it('journal pages chronologically with a stable cursor and whole-filter totals', async () => {
    const all: JournalReport['items'] = [];
    let cursor: string | null = null;
    let pages = 0;
    let first: JournalReport | null = null;
    do {
      const res = await get(
        `/reports/journal?${RANGE}&limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      expect(res.statusCode, res.body).toBe(200);
      const page = journalReportSchema.parse(res.json());
      first ??= page;
      all.push(...page.items);
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 20);
    expect(first?.totals.entryCount).toBe(all.length);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    expect(pages).toBe(Math.ceil(all.length / 7));
    const sorted = [...all].sort(
      (a, b) => a.entryDate.localeCompare(b.entryDate) || a.id.localeCompare(b.id),
    );
    expect(all.map((e) => e.id)).toEqual(sorted.map((e) => e.id));
    expect(first?.totals.debit).toBe(sumBy(all, (e) => e.total));
    expect(first?.totals.debit).toBe(first?.totals.credit);
    for (const e of all) {
      expect(sumBy(e.lines, (l) => l.debit)).toBe(sumBy(e.lines, (l) => l.credit));
      expect(e.lines.map((l) => l.lineNo)).toEqual(e.lines.map((_, i) => i + 1));
    }
    const sale = all.find((e) => e.sourceType === 'sale');
    expect(sale?.sourceRef).toMatch(/^P\d+-\d{6}$/);
    expect(all.find((e) => e.sourceType === 'cash_in')?.sourceRef).toBeNull();
    const reversal = all.find((e) => e.sourceType === 'reversal');
    expect(reversal?.reversesEntryId).toBeTruthy();
    expect(reversal?.sourceId).toBe(deletedExpenseId);
    const refundEntry = all.find((e) => e.sourceType === 'refund');
    expect(refundEntry?.sourceId).toBe(refundInvoiceId);

    // filters
    const onlyExp = journalReportSchema.parse(
      (await get(`/reports/journal?${RANGE}&sourceType=expense`)).json(),
    );
    expect(onlyExp.items).toHaveLength(3);
    const vatOutId = await accountId(f.tenant.tenantId, 'vat_output');
    const onVat = journalReportSchema.parse(
      (await get(`/reports/journal?${RANGE}&accountId=${vatOutId}`)).json(),
    );
    expect(onVat.items.length).toBe(N_SALES + 1);
    for (const e of onVat.items) expect(e.lines.some((l) => l.accountId === vatOutId)).toBe(true);
    // malformed cursor
    const bad = await get(`/reports/journal?${RANGE}&cursor=v1:nope`);
    expect(bad.statusCode).toBe(400);
  });

  it('expenses: list, summary, filters and pagination', async () => {
    const res = await get('/expenses?limit=1');
    expect(res.statusCode).toBe(200);
    const p1 = expensesPageSchema.parse(res.json());
    expect(p1.items).toHaveLength(1);
    expect(p1.nextCursor).toBeTruthy();
    expect(p1.summary).toEqual({ count: 2, total: 61_500, vatAmount: 1_500, netAmount: 60_000 });
    const p2 = expensesPageSchema.parse(
      (await get(`/expenses?limit=1&cursor=${p1.nextCursor}`)).json(),
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(p2.items[0]?.id).not.toBe(p1.items[0]?.id);
    const cashOnly = expensesPageSchema.parse((await get('/expenses?paidFrom=cash')).json());
    expect(cashOnly.items).toHaveLength(1);
    expect(cashOnly.items[0]).toMatchObject({
      vatAmount: 1_500,
      netAmount: 10_000,
      vatIncluded: true,
    });
    expect(cashOnly.items[0]?.journalEntryId).toBeTruthy();
    expect(cashOnly.summary.total).toBe(11_500);
    const none = expensesPageSchema.parse(
      (await get('/expenses?from=2026-01-01&to=2026-01-31')).json(),
    );
    expect(none.summary).toEqual({ count: 0, total: 0, vatAmount: 0, netAmount: 0 });
    expect((await get('/expenses?cursor=garbage')).statusCode).toBe(400);
    // deleted expense is gone from get and list
    expect((await get(`/expenses/${deletedExpenseId}`)).statusCode).toBe(404);
    expect((await A.del(`/expenses/${deletedExpenseId}`)).statusCode).toBe(404);
  });

  it('replaying the push and a second backfill post nothing; backfill rebuilds an identical journal', async () => {
    const before = await tbSnapshot();
    const again = await pushOps(ctx.app, f.dev, [sales[0]!.op]);
    expect(again.results[0]?.status).toBe('duplicate');
    const noop = await backfillPostings(ctx.db, { tenantId: f.tenant.tenantId });
    expect(noop).toMatchObject({ posted: 0, failed: 0 });
    expect(await tbSnapshot()).toEqual(before);

    const entryCount = (
      await ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(journalEntries)
        .where(eq(journalEntries.tenantId, f.tenant.tenantId))
    )[0]!.n;
    await ctx.db.delete(journalLines).where(eq(journalLines.tenantId, f.tenant.tenantId));
    await ctx.db.delete(journalEntries).where(eq(journalEntries.tenantId, f.tenant.tenantId));
    const rebuilt = await backfillPostings(ctx.db, { tenantId: f.tenant.tenantId });
    expect(rebuilt).toMatchObject({ posted: entryCount, exists: 0, failed: 0 });
    expect(await tbSnapshot()).toEqual(before);
    const second = await backfillPostings(ctx.db, { tenantId: f.tenant.tenantId });
    expect(second).toMatchObject({ posted: 0, failed: 0 });
  });

  async function tbSnapshot() {
    const tb = trialBalanceReportSchema.parse(
      (await get(`/reports/trial-balance?${RANGE}`)).json(),
    );
    return tb.rows.map((r) => [r.code, r.debit, r.credit]);
  }

  it('auth: roles, PIN sessions, accounting reports owner/admin only, branch scope', async () => {
    const branchId = f.tenant.branchId;
    const manager = forgeJwt(
      claimsFor(f.tenant, { sub: f.managerId, role: 'manager', bid: branchId }),
    );
    const floating = forgeJwt(
      claimsFor(f.tenant, { sub: f.managerId, role: 'manager', bid: null }),
    );
    const cashier = forgeJwt(
      claimsFor(f.tenant, { sub: f.tenant.cashierId, role: 'cashier', bid: branchId }),
    );
    const pin = forgeJwt(
      claimsFor(f.tenant, {
        sub: f.managerId,
        role: 'manager',
        bid: branchId,
        amr: 'pin',
        did: f.dev.id,
      }),
    );

    // no token / cashier / PIN session
    for (const url of [
      '/reports/vat-return?' + RANGE,
      '/dashboard/summary',
      '/expenses',
      '/accounts',
      '/reports/meta',
    ]) {
      expect((await ctx.app.inject({ method: 'GET', url: `/api/v1${url}` })).statusCode).toBe(401);
      expect((await get(url, cashier)).statusCode).toBe(403);
      expect((await get(url, pin)).statusCode).toBe(403);
      expect((await get(url, manager)).statusCode, url).toBe(200);
    }
    // the guard runs before validation: a manager gets 403 even without a query
    for (const kind of ['journal', 'trial-balance', 'profit-loss']) {
      const r = await get(`/reports/${kind}`, manager);
      expect(r.statusCode, kind).toBe(403);
      expect(errOf(r).code).toBe('FORBIDDEN');
      expect((await get(`/reports/${kind}?${RANGE}`, floating)).statusCode).toBe(403);
      expect((await get(`/reports/${kind}?${RANGE}`)).statusCode).toBe(200);
    }
    for (const kind of [
      'sales-summary',
      'sales-by-item',
      'sales-by-category',
      'payment-methods',
      'vat-return',
    ]) {
      expect((await get(`/reports/${kind}?${RANGE}`, manager)).statusCode, kind).toBe(200);
    }

    // a bound manager is locked to its branch
    const own = vatReturnReportSchema.parse(
      (await get(`/reports/vat-return?${RANGE}`, manager)).json(),
    );
    expect(own.header.branchId).toBe(branchId);
    expect(own.header.branch?.code).toBe('B01');
    const explicit = await get(`/reports/vat-return?${RANGE}&branchId=${branchId}`, manager);
    expect(explicit.statusCode).toBe(200);
    for (const url of [
      `/reports/vat-return?${RANGE}&branchId=${otherBranchId}`,
      `/dashboard/summary?branchId=${otherBranchId}`,
      `/expenses?branchId=${otherBranchId}`,
    ]) {
      const r = await get(url, manager);
      expect(r.statusCode, url).toBe(403);
      expect(errOf(r).details).toEqual({ reason: 'branch_scope' });
    }
    // a manager without a branch is tenant-wide, like the owner
    const wide = vatReturnReportSchema.parse(
      (await get(`/reports/vat-return?${RANGE}`, floating)).json(),
    );
    expect(wide.header.branchId).toBeNull();
    // owner filter by branch: B02 has nothing
    const b2 = vatReturnReportSchema.parse(
      (await get(`/reports/vat-return?${RANGE}&branchId=${otherBranchId}`)).json(),
    );
    expect(b2.sales.count).toBe(0);
    expect(b2.header.branch?.code).toBe('B02');
    const b1 = vatReturnReportSchema.parse(
      (await get(`/reports/vat-return?${RANGE}&branchId=${branchId}`)).json(),
    );
    expect(b1.sales).toEqual(wide.sales);
    // manager's expenses: own branch only
    const mExp = expensesPageSchema.parse((await get('/expenses', manager)).json());
    expect(mExp.items).toHaveLength(2);
    // meta
    const metaM = (await get('/reports/meta', manager)).json();
    expect(metaM).toMatchObject({ canSelectAll: false, lockedBranchId: branchId });
    expect(metaM.branches).toHaveLength(1);
    const metaO = (await get('/reports/meta')).json();
    expect(metaO).toMatchObject({
      canSelectAll: true,
      lockedBranchId: null,
      timezone: 'Asia/Riyadh',
    });
    expect(metaO.branches).toHaveLength(2);
    // manager can create and delete an expense in its branch
    const food = await accountId(f.tenant.tenantId, 'exp_other');
    const mc = client(ctx.app, manager);
    const made = await mc.post('/expenses', {
      expenseDate: BUSINESS_DATE,
      accountId: food,
      description: 'manager entry',
      total: 1_000,
      vatIncluded: false,
      paidFrom: 'cash',
    });
    expect(made.statusCode, made.body).toBe(201);
    expect(json(made).branchId).toBe(branchId);
    expect((await mc.del(`/expenses/${json(made).id}`)).statusCode).toBe(204);
    // another branch in the body is refused
    const wrong = await mc.post('/expenses', {
      branchId: otherBranchId,
      expenseDate: BUSINESS_DATE,
      accountId: food,
      description: 'x',
      total: 1_000,
      vatIncluded: false,
      paidFrom: 'cash',
    });
    expect(wrong.statusCode).toBe(403);
    expect(errOf(wrong).details).toEqual({ reason: 'branch_scope' });
  });

  it('report query validation: invalid_date, from_after_to, range_too_long, missing range', async () => {
    const msgs = async (q: string) => {
      const r = await get(`/reports/vat-return?${q}`);
      expect(r.statusCode, q).toBe(400);
      expect(errOf(r).code).toBe('VALIDATION_FAILED');
      return JSON.stringify(errOf(r).details);
    };
    expect(await msgs('from=2026-02-30&to=2026-03-01')).toContain('invalid_date');
    expect(await msgs('from=2026-03-02&to=2026-03-01')).toContain('from_after_to');
    expect(await msgs('from=2026-01-01&to=2027-01-02')).toContain('range_too_long'); // 367 days
    expect((await get('/reports/vat-return?from=2026-01-01&to=2026-12-31')).statusCode).toBe(200); // 365 days
    expect((await get('/reports/vat-return')).statusCode).toBe(400);
    expect((await get(`/reports/journal?${RANGE}&limit=500`)).statusCode).toBe(400);
  });
});

describe('expenses API rules', () => {
  let f: Fixture;
  let A: ReturnType<typeof client>;
  beforeAll(async () => {
    f = await createFixture(ctx, 'EXP');
    A = client(ctx.app, f.ownerToken);
  });
  const body = async (over: Record<string, unknown> = {}) => ({
    expenseDate: BUSINESS_DATE,
    accountId: await accountId(f.tenant.tenantId, 'exp_telecom'),
    description: '  internet  ',
    total: 11_500,
    vatIncluded: true,
    paidFrom: 'bank',
    ...over,
  });

  it('the server computes VAT from the total and ignores client VAT', async () => {
    const res = await A.post(
      '/expenses',
      await body({
        vatAmount: 99,
        netAmount: 1,
        tenantId: 'x',
        createdBy: 'y',
        supplierVatNumber: '310000000000003',
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const dto = expenseDtoSchema.parse(res.json());
    expect(dto).toMatchObject({
      total: 11_500,
      vatAmount: 1_500,
      netAmount: 10_000,
      vatIncluded: true,
      description: 'internet',
      paidFrom: 'bank',
      supplierVatNumber: '310000000000003',
      createdBy: { id: f.tenant.ownerId },
      version: 1,
    });
    expect(dto.account.code).toBe('5204');
    const [row] = await ctx.db.select().from(expenses).where(eq(expenses.id, dto.id));
    expect(row?.tenantId).toBe(f.tenant.tenantId);
    expect(row?.createdBy).toBe(f.tenant.ownerId);
    const [entry] = await ctx.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.sourceType, 'expense'), eq(journalEntries.sourceId, dto.id)));
    expect(entry).toMatchObject({
      total: 11_500,
      entryDate: BUSINESS_DATE,
      tenantId: f.tenant.tenantId,
    });
    expect(dto.journalEntryId).toBe(entry?.id);
    const lines = await ctx.db
      .select({ code: accounts.code, d: journalLines.debit, c: journalLines.credit })
      .from(journalLines)
      .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(eq(journalLines.entryId, entry!.id))
      .orderBy(journalLines.lineNo);
    expect(lines).toEqual([
      { code: '5204', d: 10_000, c: 0 },
      { code: '1105', d: 1_500, c: 0 },
      { code: '1104', d: 0, c: 11_500 },
    ]);
    // no VAT included
    const nv = expenseDtoSchema.parse(
      (await A.post('/expenses', await body({ vatIncluded: false }))).json(),
    );
    expect(nv).toMatchObject({ vatAmount: 0, netAmount: 11_500, vatIncluded: false });
  });

  it('validation: category, future date, ids, amounts, deleted delete', async () => {
    const cash = await accountId(f.tenant.tenantId, 'cash_on_hand');
    const header = await accountId(f.tenant.tenantId, 'operating_expenses');
    const overShort = await accountId(f.tenant.tenantId, 'cash_over_short');
    for (const accountId of [cash, header, overShort]) {
      const r = await A.post('/expenses', await body({ accountId }));
      expect(r.statusCode).toBe(400);
      expect(errOf(r).details).toEqual([{ path: ['accountId'], message: 'not_expense_category' }]);
    }
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect(tomorrow > businessDateOf(new Date(), 'Asia/Riyadh')).toBe(true);
    const fut = await A.post('/expenses', await body({ expenseDate: tomorrow }));
    expect(fut.statusCode).toBe(400);
    expect(errOf(fut).details).toEqual([{ path: ['expenseDate'], message: 'future_date' }]);
    expect(
      (await A.post('/expenses', await body({ accountId: '019a0000-0000-7000-8000-000000000000' })))
        .statusCode,
    ).toBe(404);
    expect(
      (await A.post('/expenses', await body({ branchId: '019a0000-0000-7000-8000-000000000000' })))
        .statusCode,
    ).toBe(404);
    expect((await A.post('/expenses', await body({ total: 0 }))).statusCode).toBe(400);
    expect((await A.post('/expenses', await body({ total: 1.5 }))).statusCode).toBe(400);
    expect((await A.post('/expenses', await body({ expenseDate: '2026-02-30' }))).statusCode).toBe(
      400,
    );
    // client id: honoured once, then 409 id_exists
    const id = '019a0000-0000-7000-8000-0000000000aa';
    expect((await A.post('/expenses', await body({ id }))).statusCode).toBe(201);
    const dup = await A.post('/expenses', await body({ id, total: 12_000 }));
    expect(dup.statusCode).toBe(409); // same id, different payload
    expect(errOf(dup).details).toEqual({ reason: 'id_exists' });
    // delete: reversal posted once, the expense is gone, the second delete is 404
    expect((await A.del(`/expenses/${id}`)).statusCode).toBe(204);
    const [gone] = await ctx.db.select().from(expenses).where(eq(expenses.id, id));
    expect(gone?.deletedBy).toBe(f.tenant.ownerId);
    expect(gone?.version).toBe(2);
    expect((await A.del(`/expenses/${id}`)).statusCode).toBe(404);
    const rev = await ctx.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.sourceType, 'reversal'), eq(journalEntries.sourceId, id)));
    expect(rev).toHaveLength(1);
    expect(rev[0]?.reversesEntryId).toBeTruthy();
    // PATCH does not exist
    expect((await A.patch(`/expenses/${id}`, {})).statusCode).toBe(404);
  });

  it('POST is idempotent on id: retry returns the stored row (200), posted once; races and foreign ids are clean', async () => {
    const id = '019a0000-0000-7000-8000-0000000000bb';
    const first = await A.post('/expenses', await body({ id }));
    expect(first.statusCode).toBe(201);
    const retry = await A.post('/expenses', await body({ id }));
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(first.json());
    const entries = await ctx.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.sourceType, 'expense'), eq(journalEntries.sourceId, id)));
    expect(entries).toHaveLength(1);

    // concurrent pair with a fresh id: one 201, one 200, one row, one entry
    const rid = '019a0000-0000-7000-8000-0000000000cc';
    const pair = await Promise.all([
      A.post('/expenses', await body({ id: rid })),
      A.post('/expenses', await body({ id: rid })),
    ]);
    expect(pair.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    expect(pair[0]!.json()).toEqual(pair[1]!.json());
    expect(await ctx.db.select().from(expenses).where(eq(expenses.id, rid))).toHaveLength(1);
    expect(
      await ctx.db
        .select()
        .from(journalEntries)
        .where(and(eq(journalEntries.sourceType, 'expense'), eq(journalEntries.sourceId, rid))),
    ).toHaveLength(1);

    // an id owned by another tenant: 409, never that row, and nothing is written for B
    const g = await createFixture(ctx, 'EXPB');
    const B = client(ctx.app, g.ownerToken);
    const foreign = await B.post('/expenses', {
      id,
      expenseDate: BUSINESS_DATE,
      accountId: await accountId(g.tenant.tenantId, 'exp_telecom'),
      description: 'internet',
      total: 11_500,
      vatIncluded: true,
      paidFrom: 'bank',
    });
    expect(foreign.statusCode).toBe(409);
    expect(errOf(foreign).details).toEqual({ reason: 'id_exists' });
    expect(JSON.stringify(foreign.json())).not.toContain(f.tenant.tenantId);
    expect(expensesPageSchema.parse((await B.get('/expenses')).json()).items).toEqual([]);
  });

  it('a posting failure rolls the expense back (500) and leaves no row', async () => {
    const f2 = await createFixture(ctx, 'EXPFAIL');
    const A2 = client(ctx.app, f2.ownerToken);
    const acc = await accountId(f2.tenant.tenantId, 'exp_rent');
    await ctx.db
      .update(accounts)
      .set({ deletedAt: new Date() })
      .where(and(eq(accounts.tenantId, f2.tenant.tenantId), eq(accounts.systemKey, 'bank')));
    const r = await A2.post('/expenses', {
      expenseDate: BUSINESS_DATE,
      accountId: acc,
      description: 'x',
      total: 1_000,
      vatIncluded: false,
      paidFrom: 'bank',
    });
    expect(r.statusCode).toBe(500);
    expect(errOf(r).code).toBe('INTERNAL');
    const rows = await ctx.db
      .select()
      .from(expenses)
      .where(eq(expenses.tenantId, f2.tenant.tenantId));
    expect(rows).toHaveLength(0);
  });

  it('trial balance and P&L survive a soft-deleted account that has journal lines', async () => {
    const f3 = await createFixture(ctx, 'EXPDEL');
    const A3 = client(ctx.app, f3.ownerToken);
    const acc = await accountId(f3.tenant.tenantId, 'exp_cleaning');
    const made = await A3.post('/expenses', {
      expenseDate: BUSINESS_DATE,
      accountId: acc,
      description: 'cleaning',
      total: 11_500,
      vatIncluded: true,
      paidFrom: 'cash',
    });
    expect(made.statusCode).toBe(201);
    await ctx.db.update(accounts).set({ deletedAt: new Date() }).where(eq(accounts.id, acc));
    const tb = trialBalanceReportSchema.parse(
      (await A3.get(`/reports/trial-balance?${RANGE}`)).json(),
    );
    expect(tb.balanced).toBe(true);
    expect(tb.rows.some((r) => r.code === '5206')).toBe(true);
    const pl = profitLossReportSchema.parse((await A3.get(`/reports/profit-loss?${RANGE}`)).json());
    expect(pl.totalOperatingExpenses).toBe(10_000);
    const j = journalReportSchema.parse(
      (await A3.get(`/reports/journal?${RANGE}&accountId=${acc}`)).json(),
    );
    expect(j.items).toHaveLength(1);
  });

  it('accounts list: shape, order, filters', async () => {
    const all = accountsListSchema.parse((await A.get('/accounts')).json());
    expect(all.items.length).toBeGreaterThan(30);
    expect(all.items.map((a) => a.code)).toEqual([...all.items.map((a) => a.code)].sort());
    const cats = accountsListSchema.parse((await A.get('/accounts?expenseCategory=true')).json());
    expect(cats.items.length).toBeGreaterThan(10);
    for (const a of cats.items) {
      expect(a).toMatchObject({ type: 'expense', isPostable: true, isExpenseCategory: true });
      expect(a.systemKey).not.toBe('cash_over_short');
    }
    const assets = accountsListSchema.parse(
      (await A.get('/accounts?type=asset&postable=true')).json(),
    );
    expect(assets.items.map((a) => a.code)).toEqual([
      '1101',
      '1102',
      '1103',
      '1104',
      '1105',
      '1106',
    ]);
    expect((await A.get('/accounts?postable=maybe')).statusCode).toBe(400);
  });
});

describe('dashboard', () => {
  it('matches the rows: today, yesterday, trend, top items, open shifts', async () => {
    const f = await createFixture(ctx, 'DASH');
    await openShift(ctx, f);
    const cat = await createRandomCatalog(f);
    const r = rng(7);
    let chain: InvoiceChainState = EMPTY_CHAIN;
    const sales: BuiltSale[] = [];
    for (let i = 0; i < 6; i++) {
      const s = buildRandomSale(r, f, cat, f.dev, f.shiftId, chain, i + 1);
      chain = s.nextChain;
      sales.push(s);
      await pushOps(ctx.app, f.dev, [s.op]);
    }
    const first = sales[0]!.op.payload as SettlePayload;
    const refund = makeRefund(f, first as unknown as ReturnType<typeof makeSettle>, 7, {
      previousHash: chain.lastHash,
    });
    await pushOps(ctx.app, f.dev, [op('order', 'refund', refund)]);

    // move the documents to the tenant's real "today" (the helpers use a fixed date)
    const today = businessDateOf(new Date(), 'Asia/Riyadh');
    await ctx.db
      .update(invoices)
      .set({ businessDate: today })
      .where(eq(invoices.tenantId, f.tenant.tenantId));
    await ctx.db
      .update(payments)
      .set({ businessDate: today })
      .where(eq(payments.tenantId, f.tenant.tenantId));
    await ctx.db
      .update(shifts)
      .set({ businessDate: today })
      .where(eq(shifts.tenantId, f.tenant.tenantId));

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/dashboard/summary',
      headers: bearer(f.ownerToken),
    });
    expect(res.statusCode, res.body).toBe(200);
    const d = dashboardSummarySchema.parse(res.json());
    const simple = await ctx.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.tenantId, f.tenant.tenantId), eq(invoices.type, 'simplified')));
    const credit = await ctx.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.tenantId, f.tenant.tenantId), eq(invoices.type, 'credit_note')));
    const salesTotal = sumBy(simple, (i) => i.total);
    const refunds = sumBy(credit, (i) => i.total);
    expect(d.businessDate).toBe(today);
    expect(d.branchId).toBeNull();
    expect(d.today).toEqual({
      sales: salesTotal,
      refunds,
      netSales: salesTotal - refunds,
      orders: 6,
      averageTicket: Math.floor((2 * salesTotal + 6) / 12),
      vat: sumBy(simple, (i) => i.vatTotal) - sumBy(credit, (i) => i.vatTotal),
    });
    expect(d.yesterday).toEqual({ netSales: 0, orders: 0 });
    expect(d.trend).toHaveLength(7);
    expect(d.trend.at(-1)).toEqual({
      businessDate: today,
      netSales: salesTotal - refunds,
      orders: 6,
    });
    expect(d.trend.slice(0, 6).every((t) => t.netSales === 0 && t.orders === 0)).toBe(true);
    expect(d.openShifts).toBe(1);
    expect(d.topItems.length).toBeGreaterThan(0);
    expect(d.topItems.length).toBeLessThanOrEqual(5);
    const qty = d.topItems.map((t) => t.qty);
    expect(qty).toEqual([...qty].sort((a, b) => b - a));
    expect(d.topItems.every((t) => t.qty > 0)).toBe(true);
    // the same day through the report is identical
    const sum = salesSummaryReportSchema.parse(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `/api/v1/reports/sales-summary?from=${today}&to=${today}`,
          headers: bearer(f.ownerToken),
        })
      ).json(),
    );
    expect(sum.totals.netSales).toBe(d.today.netSales);
    expect(sum.totals.invoiceCount).toBe(d.today.orders);
  });
});

describe('tenancy', () => {
  it("tenant B can never read tenant A's accounts, expenses, reports or journal", async () => {
    const a = await createFixture(ctx, 'TA');
    await openShift(ctx, a);
    const A = client(ctx.app, a.ownerToken);
    const made = await A.post('/expenses', {
      expenseDate: BUSINESS_DATE,
      accountId: await accountId(a.tenant.tenantId, 'exp_rent'),
      description: 'A rent',
      total: 50_000,
      vatIncluded: true,
      paidFrom: 'bank',
    });
    expect(made.statusCode).toBe(201);
    const aExpense = json(made).id as string;
    const aAccountIds = new Set(
      accountsListSchema.parse((await A.get('/accounts')).json()).items.map((x) => x.id),
    );

    const bT = await createTestTenant(ctx.db, 'TB');
    const bTok = (await loginOwner(ctx.app, bT)).token;
    const B = client(ctx.app, bTok);
    const bAccounts = accountsListSchema.parse((await B.get('/accounts')).json());
    expect(bAccounts.items.length).toBe(aAccountIds.size);
    for (const x of bAccounts.items) expect(aAccountIds.has(x.id)).toBe(false);

    const list = expensesPageSchema.parse((await B.get('/expenses')).json());
    expect(list.items).toEqual([]);
    expect(list.summary.count).toBe(0);
    expect((await B.get(`/expenses/${aExpense}`)).statusCode).toBe(404);
    expect((await B.del(`/expenses/${aExpense}`)).statusCode).toBe(404);
    // A's expense is untouched
    const [row] = await ctx.db.select().from(expenses).where(eq(expenses.id, aExpense));
    expect(row?.deletedAt).toBeNull();
    // B cannot use A's account or branch
    const aRent = await accountId(a.tenant.tenantId, 'exp_rent');
    const bad = await B.post('/expenses', {
      expenseDate: BUSINESS_DATE,
      accountId: aRent,
      description: 'x',
      total: 1_000,
      vatIncluded: false,
      paidFrom: 'cash',
    });
    expect(bad.statusCode).toBe(404);
    expect(
      (await B.get(`/reports/vat-return?${RANGE}&branchId=${a.tenant.branchId}`)).statusCode,
    ).toBe(404);
    expect((await B.get(`/dashboard/summary?branchId=${a.tenant.branchId}`)).statusCode).toBe(404);
    expect((await B.get(`/reports/journal?${RANGE}&accountId=${aRent}`)).json().items).toEqual([]);

    // B's reports are empty although A has a journal
    const jA = journalReportSchema.parse((await A.get(`/reports/journal?${RANGE}`)).json());
    expect(jA.totals.entryCount).toBeGreaterThan(0);
    const jB = journalReportSchema.parse((await B.get(`/reports/journal?${RANGE}`)).json());
    expect(jB.items).toEqual([]);
    expect(jB.totals).toEqual({ entryCount: 0, debit: 0, credit: 0 });
    const tbB = trialBalanceReportSchema.parse(
      (await B.get(`/reports/trial-balance?${RANGE}`)).json(),
    );
    expect(tbB.rows).toEqual([]);
    expect(tbB.balanced).toBe(true);
    const plB = profitLossReportSchema.parse((await B.get(`/reports/profit-loss?${RANGE}`)).json());
    expect(plB.netProfit).toBe(0);
    const vB = vatReturnReportSchema.parse((await B.get(`/reports/vat-return?${RANGE}`)).json());
    expect(vB.purchases.count).toBe(0);
    expect(vB.sales.count).toBe(0);
    const dB = dashboardSummarySchema.parse((await B.get('/dashboard/summary')).json());
    expect(dB.openShifts).toBe(0);
  });
});
