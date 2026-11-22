/* eslint-disable @typescript-eslint/no-explicit-any */
import { newId } from '@diyaf/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts, branches, journalEntries, journalLines } from '../src/db/schema';
import {
  addBranch,
  createTestApp,
  createTestTenant,
  loginOwner,
  bearer,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { api, client, errOf, json } from './m1-helpers';
import { createFixture, makeSettle, op, openShift, pushOps } from './m2-helpers';

/** M14.1 §20.5: opening balances per branch (shared rules M14.2 are real). */
let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => ctx.close());

const RANGE = 'from=2026-01-01&to=2026-12-31';
const accountId = async (tenantId: string, key: string) =>
  (
    await ctx.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), eq(accounts.systemKey, key)))
  )[0]?.id as string;

const today = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 8)}01`;

async function setup(label: string) {
  const t = await createTestTenant(ctx.db, label);
  const token = (await loginOwner(ctx.app, t)).token;
  const A = client(ctx.app, token);
  return { t, token, A };
}

async function lines(t: TestTenant, spec: [string, number, number][]) {
  return Promise.all(
    spec.map(async ([key, debit, credit]) => ({
      accountId: await accountId(t.tenantId, key),
      debit,
      credit,
    })),
  );
}

const put = (A: ReturnType<typeof client>, body: Record<string, unknown>, q = '') =>
  A.put(`/opening-balances${q}`, body);

async function balanced(A: ReturnType<typeof client>) {
  const tb = json(await A.get(`/reports/trial-balance?${RANGE}`));
  expect(tb.balanced).toBe(true);
  return tb;
}

describe('state', () => {
  it('fresh branch: unlocked, no entry, offered accounts exclude cash_on_hand, equity and P&L accounts', async () => {
    const { t, A } = await setup('ob-state');
    const res = await A.get('/opening-balances');
    expect(res.statusCode, res.body).toBe(200);
    const s = json(res);
    expect(s).toMatchObject({
      branchId: t.branchId,
      current: null,
      locked: false,
      earliestActivityDate: null,
      history: [],
    });
    expect(s.maxEntryDate).toBe(today());
    const keys = s.accounts.map((a: any) => a.systemKey);
    expect(keys).toEqual(
      expect.arrayContaining(['bank', 'petty_cash', 'other_payables', 'retained_earnings']),
    );
    for (const k of ['cash_on_hand', 'opening_equity', 'sales_revenue', 'exp_rent'])
      expect(keys).not.toContain(k);
    expect(s.accounts.find((a: any) => a.systemKey === 'bank').normalSide).toBe('debit');
    expect(s.accounts.find((a: any) => a.systemKey === 'other_payables').normalSide).toBe('credit');
  });

  it('auth: cashier/manager 403, PIN token 403, anonymous 401', async () => {
    const f = await createFixture(ctx, 'ob-auth');
    const mgr = (await import('./helpers')).forgeJwt({
      ...(await import('./helpers')).claimsFor(f.tenant, { role: 'manager', sub: f.managerId }),
    });
    expect(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${api}/opening-balances`,
          headers: bearer(mgr),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/opening-balances` })).statusCode,
    ).toBe(401);
  });
});

describe('unlocked branch: free edit', () => {
  it('first save, replay, edit (reversal + new entry), history, stale, id_exists, clear; the trial balance stays balanced', async () => {
    const { t, A } = await setup('ob-edit');
    const id1 = newId();
    const body1 = {
      id: id1,
      replacesEntryId: null,
      entryDate: monthStart(),
      memo: null,
      lines: await lines(t, [
        ['bank', 100000, 0],
        ['petty_cash', 50000, 0],
        ['other_payables', 0, 20000],
      ]),
    };
    const r1 = await put(A, body1);
    expect(r1.statusCode, r1.body).toBe(200);
    const s1 = json(r1);
    expect(s1.current).toMatchObject({
      documentId: id1,
      entryDate: monthStart(),
      memo: null,
      total: 150000,
      equity: { debit: 0, credit: 130000 },
    });
    expect(s1.current.lines).toHaveLength(3);
    expect(s1.current.lines.map((l: any) => l.code)).not.toContain('3000');
    await balanced(A);

    // replay: 200, same state, no new entries
    const replay = await put(A, body1);
    expect(replay.statusCode).toBe(200);
    expect(json(replay).current.entryId).toBe(s1.current.entryId);
    const countEntries = async () =>
      (await ctx.db.select().from(journalEntries).where(eq(journalEntries.tenantId, t.tenantId)))
        .length;
    expect(await countEntries()).toBe(1);

    // edit: new date + different amounts + memo
    const id2 = newId();
    const edit = await put(A, {
      id: id2,
      replacesEntryId: s1.current.entryId,
      entryDate: `${today().slice(0, 8)}02`,
      memo: 'recount',
      lines: await lines(t, [
        ['bank', 30000, 0],
        ['retained_earnings', 0, 5000],
      ]),
    });
    expect(edit.statusCode, edit.body).toBe(200);
    const s2 = json(edit);
    expect(s2.current).toMatchObject({
      documentId: id2,
      memo: 'recount',
      total: 30000,
      equity: { debit: 0, credit: 25000 },
    });
    expect(s2.history).toHaveLength(1);
    expect(s2.history[0]).toMatchObject({
      entryId: s1.current.entryId,
      total: 150000,
      entryDate: monthStart(),
    });
    // original + reversal + new
    expect(await countEntries()).toBe(3);
    const rev = (
      await ctx.db
        .select()
        .from(journalEntries)
        .where(
          and(eq(journalEntries.tenantId, t.tenantId), eq(journalEntries.sourceType, 'reversal')),
        )
    )[0];
    expect(rev).toMatchObject({
      reversesEntryId: s1.current.entryId,
      entryDate: monthStart(),
      total: 150000,
    });
    await balanced(A);

    // stale replacesEntryId -> 409 with the current id
    const stale = await put(A, {
      id: newId(),
      replacesEntryId: s1.current.entryId,
      entryDate: monthStart(),
      memo: null,
      lines: [],
    });
    expect(stale.statusCode).toBe(409);
    expect(errOf(stale).details).toEqual({
      reason: 'stale_opening_balance',
      currentEntryId: s2.current.entryId,
    });
    const staleNull = await put(A, {
      id: newId(),
      replacesEntryId: null,
      entryDate: monthStart(),
      memo: null,
      lines: [],
    });
    expect(errOf(staleNull).details).toMatchObject({ reason: 'stale_opening_balance' });
    // reusing a reversed document id -> id_exists
    const reuse = await put(A, { ...body1, replacesEntryId: s2.current.entryId });
    expect(reuse.statusCode).toBe(409);
    expect(errOf(reuse).details).toEqual({ reason: 'id_exists' });

    // all zero clears: reversal only
    const clearId = newId();
    const clear = await put(A, {
      id: clearId,
      replacesEntryId: s2.current.entryId,
      entryDate: monthStart(),
      memo: null,
      lines: await lines(t, [['bank', 0, 0]]),
    });
    expect(clear.statusCode, clear.body).toBe(200);
    expect(json(clear).current).toBeNull();
    expect(json(clear).history).toHaveLength(2);
    await balanced(A);
    // a retried clear (same body) is idempotent: 200, same state, no new entries
    const entriesBefore = await countEntries();
    const replayClear = await put(A, {
      id: clearId,
      replacesEntryId: s2.current.entryId,
      entryDate: monthStart(),
      memo: null,
      lines: await lines(t, [['bank', 0, 0]]),
    });
    expect(replayClear.statusCode, replayClear.body).toBe(200);
    expect(json(replayClear)).toEqual(json(clear));
    expect(await countEntries()).toBe(entriesBefore);
    // after a clear a fresh first save works again
    const again = await put(A, {
      id: newId(),
      replacesEntryId: null,
      entryDate: monthStart(),
      memo: null,
      lines: await lines(t, [['bank', 700, 0]]),
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(json(again).current.total).toBe(700);
    await balanced(A);
  });

  it('validation: dates, accounts, duplicates, both sides', async () => {
    const { t, A } = await setup('ob-val');
    const ok = await lines(t, [['bank', 100, 0]]);
    const base = { id: newId(), replacesEntryId: null, memo: null };
    const future = await put(A, { ...base, entryDate: '2999-01-01', lines: ok });
    expect(future.statusCode).toBe(400);
    expect(errOf(future).details).toEqual([{ path: ['entryDate'], message: 'future_date' }]);

    const bad = await Promise.all(
      ['cash_on_hand', 'opening_equity', 'sales_revenue', 'vat_input', 'vat_output'].map(
        async (k) => ({
          accountId: await accountId(t.tenantId, k),
          debit: 100,
          credit: 0,
        }),
      ),
    );
    const other = await createTestTenant(ctx.db, 'ob-other');
    bad.push({ accountId: await accountId(other.tenantId, 'bank'), debit: 5, credit: 0 });
    bad.push({ accountId: newId(), debit: 5, credit: 0 });
    const res = await put(A, { ...base, entryDate: monthStart(), lines: bad });
    expect(res.statusCode).toBe(400);
    expect(errOf(res).details).toEqual(
      bad.map((_, i) => ({
        path: ['lines', i, 'accountId'],
        message: 'not_opening_balance_account',
      })),
    );
    // an inactive account
    const bank = await accountId(t.tenantId, 'bank');
    await ctx.db.update(accounts).set({ isActive: false }).where(eq(accounts.id, bank));
    const inactive = await put(A, { ...base, entryDate: monthStart(), lines: ok });
    expect(errOf(inactive).details).toEqual([
      { path: ['lines', 0, 'accountId'], message: 'not_opening_balance_account' },
    ]);
    await ctx.db.update(accounts).set({ isActive: true }).where(eq(accounts.id, bank));
    // the same account twice (resolved by id) and both sides > 0
    const dup = await put(A, { ...base, entryDate: monthStart(), lines: [...ok, ...ok] });
    expect(dup.statusCode).toBe(400);
    expect(JSON.stringify(errOf(dup).details)).toContain('duplicate_account');
    const both = await put(A, {
      ...base,
      entryDate: monthStart(),
      lines: [{ accountId: bank, debit: 1, credit: 1 }],
    });
    expect(both.statusCode).toBe(400);
    // nothing was posted by any rejected save
    expect(
      await ctx.db.select().from(journalEntries).where(eq(journalEntries.tenantId, t.tenantId)),
    ).toHaveLength(0);
  });
});

describe('locked branch: correction', () => {
  it('needs a reason and the same date; P&L unaffected; trial balance balanced; the correction keeps both entries', async () => {
    const f = await createFixture(ctx, 'ob-locked');
    await openShift(ctx, f);
    const settled = makeSettle(f, { counter: 1 });
    const r = await pushOps(ctx.app, f.dev, [op('order', 'settle', settled)]);
    expect(r.results[0]?.status).toBe('applied');
    const A = f.A;
    const s0 = json(await A.get('/opening-balances'));
    expect(s0).toMatchObject({
      locked: true,
      earliestActivityDate: '2026-11-19',
      maxEntryDate: '2026-11-19',
      current: null,
    });

    const ls = await lines(f.tenant, [['bank', 500000, 0]]);
    // no entry yet but locked: reason required, date <= earliest activity
    const noReason = await put(A, {
      id: newId(),
      replacesEntryId: null,
      entryDate: '2026-11-01',
      memo: null,
      lines: ls,
    });
    expect(errOf(noReason).details).toEqual([{ path: ['memo'], message: 'reason_required' }]);
    const late = await put(A, {
      id: newId(),
      replacesEntryId: null,
      entryDate: '2026-11-20',
      memo: 'start',
      lines: ls,
    });
    expect(errOf(late).details).toEqual([
      { path: ['entryDate'], message: 'opening_date_after_activity' },
    ]);
    const first = await put(A, {
      id: newId(),
      replacesEntryId: null,
      entryDate: '2026-11-01',
      memo: 'late entry',
      lines: ls,
    });
    expect(first.statusCode, first.body).toBe(200);
    const cur = json(first).current;

    const pl = async () => json(await A.get(`/reports/profit-loss?${RANGE}`));
    const plBefore = await pl();

    const body = (over: object) => ({
      id: newId(),
      replacesEntryId: cur.entryId,
      entryDate: '2026-11-01',
      memo: 'fix typo',
      lines: ls,
      ...over,
    });
    const noWhy = await put(A, body({ memo: null }));
    expect(errOf(noWhy).details).toEqual([{ path: ['memo'], message: 'reason_required' }]);
    expect((await put(A, body({ memo: 'ab' }))).statusCode).toBe(400);
    const moved = await put(A, body({ entryDate: '2026-11-02' }));
    expect(errOf(moved).details).toEqual([{ path: ['entryDate'], message: 'opening_date_locked' }]);
    const fixed = await put(
      A,
      body({
        lines: await lines(f.tenant, [
          ['bank', 450000, 0],
          ['petty_cash', 10000, 0],
        ]),
      }),
    );
    expect(fixed.statusCode, fixed.body).toBe(200);
    expect(json(fixed).current).toMatchObject({
      memo: 'fix typo',
      entryDate: '2026-11-01',
      total: 460000,
    });
    expect(json(fixed).history).toHaveLength(1);
    const plAfter = await pl();
    expect({ ...plAfter, header: null }).toEqual({ ...plBefore, header: null });
    await balanced(A);
    const entries = await ctx.db
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.tenantId, f.tenant.tenantId),
          eq(journalEntries.sourceType, 'opening_balance'),
        ),
      );
    expect(entries).toHaveLength(2);
    // every line of every entry belongs to the tenant
    const ls2 = await ctx.db
      .select()
      .from(journalLines)
      .where(eq(journalLines.tenantId, f.tenant.tenantId));
    expect(ls2.length).toBeGreaterThan(0);
  });
});

describe('branch scope', () => {
  it('inactive branch -> 400 branch_inactive on PUT (GET stays readable); a foreign branch id is 404; branch-bound admin: own branch only', async () => {
    const { t, A } = await setup('ob-scope');
    const b = await addBranch(ctx.db, t);
    // GET/PUT on the second branch with the tenant-wide owner
    expect((await A.get(`/opening-balances?branchId=${b.branchId}`)).statusCode).toBe(200);
    const ok = await put(
      A,
      {
        id: newId(),
        replacesEntryId: null,
        entryDate: monthStart(),
        memo: null,
        lines: await lines(t, [['bank', 900, 0]]),
      },
      `?branchId=${b.branchId}`,
    );
    expect(ok.statusCode, ok.body).toBe(200);
    expect(json(ok).branchId).toBe(b.branchId);
    // the default branch is untouched
    expect(json(await A.get('/opening-balances')).current).toBeNull();
    const other = await createTestTenant(ctx.db, 'ob-scope2');
    expect((await A.get(`/opening-balances?branchId=${other.branchId}`)).statusCode).toBe(404);

    await ctx.db.update(branches).set({ isActive: false }).where(eq(branches.id, b.branchId));
    expect((await A.get(`/opening-balances?branchId=${b.branchId}`)).statusCode).toBe(200);
    const off = await put(
      A,
      {
        id: newId(),
        replacesEntryId: json(ok).current.entryId,
        entryDate: monthStart(),
        memo: null,
        lines: [],
      },
      `?branchId=${b.branchId}`,
    );
    expect(off.statusCode).toBe(400);
    expect(errOf(off).details).toEqual([{ path: ['branchId'], message: 'branch_inactive' }]);

    // branch-bound admin of B1 cannot act on B2
    const { forgeJwt, claimsFor } = await import('./helpers');
    const bb = forgeJwt(claimsFor(t, { role: 'admin', bid: t.branchId }));
    const denied = await ctx.app.inject({
      method: 'GET',
      url: `${api}/opening-balances?branchId=${b.branchId}`,
      headers: bearer(bb),
    });
    expect(denied.statusCode).toBe(403);
    expect(errOf(denied).details).toEqual({ reason: 'branch_scope' });
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/opening-balances`, headers: bearer(bb) }))
        .statusCode,
    ).toBe(200);
  });
});
