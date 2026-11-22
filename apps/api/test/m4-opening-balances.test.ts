/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  journalReportSchema,
  profitLossReportSchema,
  trialBalanceReportSchema,
} from '@diyaf/shared';
import { and, eq, min } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { accounts, expenses, journalEntries, journalLines } from '../src/db/schema';
import { parseEnv } from '../src/env';
import { seedDemo } from '../src/seed';
import { TEST_DATABASE_URL } from './config';
import { api } from './m1-helpers';

/** M4.5b (#112): the demo seed posts one balanced opening_balance entry per tenant. */

const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_opening_test`;
const dbUrl = (() => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const uploadDir = mkdtempSync(path.join(tmpdir(), 'diyaf-opening-uploads-'));
const RANGE = 'from=2026-01-01&to=2026-12-31';

let db: Db;
let pool: { end: () => Promise<void> };
let env: ReturnType<typeof parseEnv>;
let tenantId: string;
let branchId: string;
let token: string;
let app: Awaited<ReturnType<typeof buildApp>>;

const adminUrl = () => {
  const a = new URL(dbUrl);
  a.pathname = '/postgres';
  return a.toString();
};

const openings = () =>
  db
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.sourceType, 'opening_balance'),
        eq(journalEntries.sourceId, branchId), // M13: one per branch; this file checks Riyadh (B01)
      ),
    );

async function get(url: string) {
  const res = await app.inject({
    method: 'GET',
    url: `${api}${url}`,
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.statusCode).toBe(200);
  return res.json();
}

beforeAll(async () => {
  const c = new pg.Client({ connectionString: adminUrl() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await c.query(`CREATE DATABASE "${dbName}"`);
  await c.end();
  await runMigrations(dbUrl);
  env = parseEnv({ ...process.env, DATABASE_URL: dbUrl, UPLOAD_DIR: uploadDir });
  ({ db, pool } = createDb(dbUrl));
  const seeded = await seedDemo(db, env);
  tenantId = seeded.tenantId;
  branchId = seeded.branchId;
  app = await buildApp({ env, db, logger: false });
  await app.ready();
  const login = await app.inject({
    method: 'POST',
    url: `${api}/auth/login`,
    payload: { email: env.SEED_OWNER_EMAIL, password: env.SEED_OWNER_PASSWORD },
  });
  token = (login.json() as { accessToken: string }).accessToken;
}, 120_000);

afterAll(async () => {
  await app.close();
  await pool.end();
  rmSync(uploadDir, { recursive: true, force: true });
  const c = new pg.Client({ connectionString: adminUrl() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await c.end();
});

describe('seed opening balances (#112)', () => {
  it('posts exactly one balanced entry: Dr petty_cash 10,000 + bank 50,000, Cr opening_equity 60,000', async () => {
    const rows = await openings();
    expect(rows).toHaveLength(1);
    const e = rows[0]!;
    expect(e.sourceId).toBe(branchId);
    expect(e.branchId).toBe(branchId);
    expect(e.total).toBe(6_000_000);
    const lines = await db
      .select({ key: accounts.systemKey, debit: journalLines.debit, credit: journalLines.credit })
      .from(journalLines)
      .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(and(eq(journalLines.tenantId, tenantId), eq(journalLines.entryId, e.id)));
    const byKey = Object.fromEntries(lines.map((l) => [l.key, l]));
    expect(byKey.petty_cash).toMatchObject({ debit: 1_000_000, credit: 0 });
    expect(byKey.bank).toMatchObject({ debit: 5_000_000, credit: 0 });
    expect(byKey.opening_equity).toMatchObject({ debit: 0, credit: 6_000_000 });
    expect(lines.reduce((s, l) => s + l.debit, 0)).toBe(lines.reduce((s, l) => s + l.credit, 0));
  });

  it('is dated on or before the earliest expense', async () => {
    const [e] = await openings();
    const [m] = await db
      .select({ d: min(expenses.expenseDate) })
      .from(expenses)
      .where(eq(expenses.tenantId, tenantId));
    expect(e!.entryDate <= m!.d!).toBe(true);
    expect(e!.entryDate.endsWith('-01')).toBe(true);
  });

  it('re-running the seed posts nothing new', async () => {
    const before = await db.select({ n: journalEntries.id }).from(journalEntries);
    const again = await seedDemo(db, env);
    expect(again.created).not.toContain('opening balances');
    expect(await openings()).toHaveLength(1);
    expect(await db.select({ n: journalEntries.id }).from(journalEntries)).toHaveLength(
      before.length,
    );
  });

  it('leaves petty_cash and bank >= 0 and the trial balance balanced', async () => {
    const tb = trialBalanceReportSchema.parse(await get(`/reports/trial-balance?${RANGE}`));
    expect(tb.balanced).toBe(true);
    const cash = tb.rows.find((r) => r.code === '1102');
    const bank = tb.rows.find(
      (r) => r.nameEn.length > 0 && r.type === 'asset' && r.code === '1104',
    );
    expect(cash!.closingBalance).toBeGreaterThanOrEqual(0);
    for (const r of tb.rows.filter((r) => r.closingBalance < 0 && r.type === 'asset'))
      throw new Error(`asset ${r.code} negative`);
    if (bank) expect(bank.closingBalance).toBeGreaterThanOrEqual(0);
    // consolidated: Riyadh 60,000 + Jeddah 35,000 (M13, #151)
    expect(tb.rows.find((r) => r.type === 'equity')!.closingCredit).toBe(9_500_000);
  });

  it('journal report filtered by sourceType=opening_balance returns it', async () => {
    const j = journalReportSchema.parse(
      await get(`/reports/journal?${RANGE}&sourceType=opening_balance&branchId=${branchId}`),
    );
    expect(j.items).toHaveLength(1);
    expect(j.items[0]!.sourceType).toBe('opening_balance');
    expect(j.items[0]!.total).toBe(6_000_000);
  });

  it('P&L is unaffected (no equity line)', async () => {
    const pl = profitLossReportSchema.parse(await get(`/reports/profit-loss?${RANGE}`));
    expect(JSON.stringify(pl)).not.toContain('opening_equity');
    // operating expenses still equal the seeded demo expenses net of VAT (opening adds nothing)
    expect(pl.totalOperatingExpenses).toBeGreaterThan(0);
    const [e] = await openings();
    const lines = await db
      .select({ id: journalLines.id })
      .from(journalLines)
      .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(and(eq(journalLines.entryId, e!.id), eq(accounts.type, 'expense')));
    expect(lines).toHaveLength(0);
  });

  it('dates itself before older data when the seed runs against a DB that already has it', async () => {
    const [e] = await openings();
    await db.delete(journalLines).where(eq(journalLines.entryId, e!.id));
    await db.delete(journalEntries).where(eq(journalEntries.id, e!.id));
    const [x] = await db.select().from(expenses).where(eq(expenses.tenantId, tenantId)).limit(1);
    await db.update(expenses).set({ expenseDate: '2026-02-17' }).where(eq(expenses.id, x!.id));
    const res = await seedDemo(db, env);
    expect(res.created).toContain('opening balances');
    const [again] = await openings();
    expect(again!.entryDate).toBe('2026-02-01');
  });
});

describe('M14 opening-balances API on the seeded demo (#161)', () => {
  const call = (method: 'GET' | 'PUT', url: string, payload?: object) =>
    app.inject({
      method,
      url: `${api}${url}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    });

  it('both demo branches are locked and their current entry is the seeded one', async () => {
    const brs = (await get('/branches')).items as { id: string; code: string }[];
    expect(brs.map((b) => b.code)).toEqual(['B01', 'B02']);
    for (const b of brs) {
      const st = (await get(`/opening-balances?branchId=${b.id}`)) as any;
      expect(st.locked).toBe(true);
      expect(st.current.documentId).toBe(b.id);
      expect(st.current.lines.map((l: { code: string }) => l.code).length).toBe(2);
      expect(st.current.equity.credit).toBe(st.current.total);
    }
  });

  it('a correction of the seeded entry reverses it, never re-seeds, and keeps the books balanced', async () => {
    const st = (await get(`/opening-balances?branchId=${branchId}`)) as any;
    const lines = st.current.lines.map((l: any) => ({
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
    }));
    lines[0].debit += 100;
    const newDoc = '01900000-0000-7000-8000-000000000042';
    const res = await call('PUT', `/opening-balances?branchId=${branchId}`, {
      id: newDoc,
      replacesEntryId: st.current.entryId,
      entryDate: st.current.entryDate,
      memo: 'recount of the cash box',
      lines,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().current.documentId).toBe(newDoc);
    expect(res.json().history).toHaveLength(1);
    await seedDemo(db, env); // the guard sees source_id = branch id: nothing re-posted
    expect(((await get(`/opening-balances?branchId=${branchId}`)) as any).current.documentId).toBe(
      newDoc,
    );
    const tb = await get(`/reports/trial-balance?${RANGE}`);
    expect(tb.balanced).toBe(true);
  });
});
