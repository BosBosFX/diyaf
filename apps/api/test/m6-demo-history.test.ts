import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  addDaysToBusinessDate,
  dashboardSummarySchema,
  profitLossReportSchema,
  shiftsPageSchema,
  trialBalanceReportSchema,
  vatReturnReportSchema,
} from '@diyaf/shared';
import { and, eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { devices, invoiceCounters, invoices, orderLines } from '../src/db/schema';
import { parseEnv } from '../src/env';
import { loadKdsSnapshot } from '../src/routes/kds/tickets';
import { createDevice } from '../src/routes/devices/service';
import { seedDemo } from '../src/seed';
import { TEST_DATABASE_URL } from './config';
import { api } from './m1-helpers';

/** M6.3b X5 (#134, §15.6): seeded history through the real push handlers. */
const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_m6hist_test`;
const dbUrl = (() => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const uploadDir = mkdtempSync(path.join(tmpdir(), 'diyaf-hist-uploads-'));

let db: Db;
let pool: { end: () => Promise<void> };
let env: ReturnType<typeof parseEnv>;
let app: Awaited<ReturnType<typeof buildApp>>;
let tenantId: string;
let token: string;
let seedMs = 0;
let seeded: Awaited<ReturnType<typeof seedDemo>>;
let today = '';

const adminUrl = () => {
  const a = new URL(dbUrl);
  a.pathname = '/postgres';
  return a.toString();
};
async function get(url: string) {
  const res = await app.inject({
    method: 'GET',
    url: `${api}${url}`,
    headers: { authorization: `Bearer ${token}` },
  });
  expect(res.statusCode, url).toBe(200);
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
  const t0 = Date.now();
  seeded = await seedDemo(db, env);
  seedMs = Date.now() - t0;
  console.log(
    `X5 seed time ${seedMs} ms; ${seeded.created.filter((x) => x.startsWith('demo history')).join()}`,
  );
  tenantId = seeded.tenantId;
  today = (
    await db.execute(sql`select to_char(now() at time zone 'Asia/Riyadh','YYYY-MM-DD') as d`)
  ).rows[0]!.d as string;
  app = await buildApp({ env, db, logger: false });
  await app.ready();
  const login = await app.inject({
    method: 'POST',
    url: `${api}/auth/login`,
    payload: { email: env.SEED_OWNER_EMAIL, password: env.SEED_OWNER_PASSWORD },
  });
  token = (login.json() as { accessToken: string }).accessToken;
}, 240_000);

afterAll(async () => {
  await app.close();
  await pool.end();
  rmSync(uploadDir, { recursive: true, force: true });
  const c = new pg.Client({ connectionString: adminUrl() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await c.end();
});

describe('X5 seeded history', () => {
  it('H01 is a revoked pos device; invoices are 21 days on an intact chain equal to the counter', async () => {
    const devs = await db.select().from(devices).where(eq(devices.tenantId, tenantId));
    expect(devs.map((d) => d.code).sort()).toEqual(['H01', 'H02']);
    expect(devs.every((d) => d.revokedAt !== null)).toBe(true);
    // M13: H01 belongs to B01 (Riyadh); Jeddah's H02 history is covered in m13-seed.test.ts.
    const inv = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.tenantId, tenantId), eq(invoices.branchId, seeded.branchId)));
    expect(inv.length).toBeGreaterThan(400);
    expect(inv.every((i) => i.chainOk)).toBe(true);
    expect(inv.every((i) => i.invoiceNumber.startsWith('H01-'))).toBe(true);
    expect(new Set(inv.map((i) => i.businessDate)).size).toBe(21);
    expect(inv.some((i) => i.type === 'credit_note')).toBe(true);
    const [ctr] = await db
      .select()
      .from(invoiceCounters)
      .where(
        and(
          eq(invoiceCounters.tenantId, tenantId),
          eq(invoiceCounters.deviceId, devs.find((d) => d.code === 'H01')!.id),
        ),
      );
    expect(ctr?.lastCounter).toBe(Math.max(...inv.map((i) => i.counter)));
    expect(ctr?.lastCounter).toBe(inv.length);
    expect(seedMs).toBeLessThan(120_000); // ~14 s alone; budget 15 s measured on an idle machine;
  });

  it('the stored Z summary of a history shift shows the cashier name', async () => {
    const [row] = await db
      .execute(
        sql`select z_summary::text as z from shifts where tenant_id = ${tenantId} and status = 'closed' limit 1`,
      )
      .then((r) => r.rows as { z: string }[]);
    expect(row?.z).toMatch(/Ahmed Alharbi|Sara Alqahtani|أحمد الحربي|سارة القحطاني/);
  });

  it('trial balance balances, 21 closed shifts, no cash or bank below zero, P&L and VAT positive', async () => {
    const range = `from=${addDaysToBusinessDate(today, -60)}&to=${today}`;
    const tb = trialBalanceReportSchema.parse(await get(`/reports/trial-balance?${range}`));
    expect(tb.balanced).toBe(true);
    for (const r of tb.rows.filter((r) => r.type === 'asset'))
      expect(r.closingBalance, `asset ${r.code}`).toBeGreaterThanOrEqual(0);
    const shifts = shiftsPageSchema.parse(
      await get(`/shifts?limit=200&status=closed&branchId=${seeded.branchId}`),
    );
    expect(shifts.items).toHaveLength(21);
    // Over the whole seeded history, not "month start → today": early in a month only a few history
    // days fall inside it and the month's expenses can outweigh them (the test failed on 8 December).
    const pl = profitLossReportSchema.parse(await get(`/reports/profit-loss?${range}`));
    expect(pl.netProfit).toBeGreaterThan(0);
    const vat = vatReturnReportSchema.parse(await get(`/reports/vat-return?${range}`));
    expect(vat.netVatDue).toBeGreaterThan(0);
  });

  it('dashboard 7-day trend: 6 populated past days, today empty', async () => {
    const d = dashboardSummarySchema.parse(
      await get(`/dashboard/summary?branchId=${seeded.branchId}`),
    );
    expect(d.trend).toHaveLength(7);
    expect(d.trend.slice(0, 6).every((t) => t.netSales > 0 && t.orders > 0)).toBe(true);
    expect(d.trend[6]?.netSales).toBe(0);
  });

  it('history lines are served and the KDS snapshot holds no history ticket', async () => {
    const [n] = await db
      .select({
        n: sql<number>`count(*) filter (where served_at is null and sent_at is not null)`.mapWith(
          Number,
        ),
      })
      .from(orderLines)
      .where(eq(orderLines.tenantId, tenantId));
    expect(n?.n).toBe(0);
    const snap = await loadKdsSnapshot(db, tenantId, seeded.branchId, null);
    expect(snap.tickets).toHaveLength(0);
    expect(snap.recent).toHaveLength(0);
  });

  it('a second seed adds nothing; the first real tablet is still P01', async () => {
    const before = (await db.execute(sql`select count(*)::int n from invoices`)).rows[0]!.n;
    const again = await seedDemo(db, env);
    expect(again.created.some((c) => c.startsWith('demo history'))).toBe(false);
    expect((await db.execute(sql`select count(*)::int n from invoices`)).rows[0]!.n).toBe(before);
    const dev = await createDevice(
      db,
      {
        kind: 'user',
        tenantId,
        branchId: null,
        userId: seeded.tenantId,
        role: 'owner',
        deviceId: null,
        amr: 'pwd',
      },
      { name: 'Tablet', type: 'pos' },
    );
    expect(dev.device.code).toBe('P01');
  });
});
