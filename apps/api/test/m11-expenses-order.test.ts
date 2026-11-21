import { expensesPageSchema } from '@diyaf/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts } from '../src/db/schema';
import { createTestApp, createTestTenant, loginOwner, type TestCtx } from './helpers';
import { client } from './m1-helpers';

/** M11.1b: expenses list is ordered expense_date DESC, created_at DESC, id DESC; paging is stable. */
let ctx: TestCtx;
let A: ReturnType<typeof client>;
beforeAll(async () => {
  ctx = await createTestApp();
  const t = await createTestTenant(ctx.db, 'EXO');
  const login = await loginOwner(ctx.app, t);
  A = client(ctx.app, login.token);
  const [acc] = await ctx.db
    .select()
    .from(accounts)
    .where(and(eq(accounts.tenantId, t.tenantId), eq(accounts.systemKey, 'exp_other')));
  accountId = acc!.id;
});
afterAll(async () => {
  await ctx.close();
});
let accountId = '';

describe('GET /expenses order', () => {
  it('sorts by expense date desc with stable ties and pages without skips or duplicates', async () => {
    // created in this order; dates deliberately out of creation order, with same-date ties
    const dates = [
      '2026-10-05',
      '2026-10-09',
      '2026-10-05',
      '2026-10-01',
      '2026-10-09',
      '2026-10-05',
    ];
    const created: { id: string; date: string }[] = [];
    for (const [i, d] of dates.entries()) {
      const res = await A.post('/expenses', {
        expenseDate: d,
        accountId,
        description: `e${i}`,
        total: 1_000 + i,
        vatIncluded: false,
        paidFrom: 'cash',
      });
      expect(res.statusCode, res.body).toBe(201);
      created.push({ id: res.json().id, date: d });
    }
    // expected: date desc, then newest created first
    const expected = created
      .map((c, i) => ({ ...c, i }))
      .sort((a, b) => (a.date === b.date ? b.i - a.i : a.date < b.date ? 1 : -1))
      .map((c) => c.id);

    const all = expensesPageSchema.parse((await A.get('/expenses?limit=50')).json());
    expect(all.items.map((e) => e.id)).toEqual(expected);
    expect(all.summary.count).toBe(6);
    expect(all.summary.total).toBe(6_000 + 15);

    for (const limit of [1, 2, 4]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const url = `/expenses?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const page = expensesPageSchema.parse((await A.get(url)).json());
        seen.push(...page.items.map((e) => e.id));
        expect(page.summary.count).toBe(6);
        cursor = page.nextCursor;
      } while (cursor && ++pages < 20);
      expect(seen).toEqual(expected);
    }
  });
});
