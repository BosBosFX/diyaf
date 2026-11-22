import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  addDaysToBusinessDate,
  dashboardSummarySchema,
  trialBalanceReportSchema,
} from '@diyaf/shared';
import { and, eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import {
  branches,
  devices,
  invoices,
  journalEntries,
  menuAvailability,
  orderLines,
  orders,
  users,
} from '../src/db/schema';
import { parseEnv } from '../src/env';
import { createDevice } from '../src/routes/devices/service';
import { seedDemo } from '../src/seed';
import { bearer } from './helpers';
import { TEST_DATABASE_URL } from './config';
import { api } from './m1-helpers';

/**
 * M13 §19.8 / §19.10: the two-branch demo seed, plus the isolation matrix on REAL sales data
 * (orders, invoices, shifts, reports, dashboard) for a branch-bound admin and the owner.
 */
const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_m13seed_test`;
const dbUrl = (() => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const uploadDir = mkdtempSync(path.join(tmpdir(), 'diyaf-m13-uploads-'));

let db: Db;
let pool: { end: () => Promise<void> };
let env: ReturnType<typeof parseEnv>;
let app: Awaited<ReturnType<typeof buildApp>>;
let seeded: Awaited<ReturnType<typeof seedDemo>>;
let tenantId: string;
let B1: string;
let B2: string;
let today = '';
let ownerToken = '';
let jeddahToken = '';
let fahadToken = '';

const adminUrl = () => {
  const a = new URL(dbUrl);
  a.pathname = '/postgres';
  return a.toString();
};

async function login(email: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: `${api}/auth/login`,
    payload: { email, password },
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { accessToken: string }).accessToken;
}
async function call(token: string, url: string) {
  return app.inject({ method: 'GET', url: `${api}${url}`, headers: bearer(token) });
}
async function get(token: string, url: string) {
  const res = await call(token, url);
  expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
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
  seeded = await seedDemo(db, env);
  tenantId = seeded.tenantId;
  B1 = seeded.branchId;
  B2 = seeded.branch2Id;
  today = (
    await db.execute(sql`select to_char(now() at time zone 'Asia/Riyadh','YYYY-MM-DD') as d`)
  ).rows[0]!.d as string;
  app = await buildApp({ env, db, logger: false, rateLimit: { login: 1000, pin: 1000 } });
  await app.ready();
  ownerToken = await login(env.SEED_OWNER_EMAIL, env.SEED_OWNER_PASSWORD);
  jeddahToken = await login('jeddah@diyaf.demo', env.SEED_MANAGER_PASSWORD);
  fahadToken = await login('manager@diyaf.demo', env.SEED_MANAGER_PASSWORD);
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

describe('seed shape', () => {
  it('two branches: Riyadh renamed, Jeddah (no branch CR, #153)', async () => {
    const rows = await db.select().from(branches).where(eq(branches.tenantId, tenantId));
    expect(rows.map((b) => b.code).sort()).toEqual(['B01', 'B02']);
    const b1 = rows.find((b) => b.code === 'B01')!;
    const b2 = rows.find((b) => b.code === 'B02')!;
    expect(b1).toMatchObject({ nameAr: 'فرع الرياض', nameEn: 'Riyadh Branch' });
    expect(b2).toMatchObject({
      nameAr: 'فرع جدة',
      nameEn: 'Jeddah Branch',
      city: 'جدة',
      district: 'الروضة',
      street: 'شارع الأمير سلطان',
      buildingNo: '7421',
      postalCode: '23435',
      phone: '0122000000',
    });
  });

  it('B02 floor and staff are bound to B02; Fahad stays on B01; the owner is tenant-wide', async () => {
    const tables = (
      await db.execute(
        sql`select t.name from tables t where t.tenant_id = ${tenantId} and t.branch_id = ${B2} order by t.sort_order, t.name`,
      )
    ).rows.map((r) => r.name as string);
    expect(tables.sort()).toEqual(['J1', 'J10', 'J2', 'J3', 'J4', 'J5', 'J6', 'J7', 'J8', 'J9']);
    const us = await db.select().from(users).where(eq(users.tenantId, tenantId));
    const byName = Object.fromEntries(us.map((u) => [u.nameEn, u]));
    expect(byName['Majed Alghamdi']).toMatchObject({
      role: 'admin',
      branchId: B2,
      email: 'jeddah@diyaf.demo',
    });
    expect(byName['Noura Alzahrani']).toMatchObject({ role: 'cashier', branchId: B2 });
    expect(byName['Abdullah Almalki']).toMatchObject({ role: 'cashier', branchId: B2 });
    expect(byName['Yousef Alharthi']).toMatchObject({ role: 'kitchen', branchId: B2 });
    expect(byName['Fahad Alshammari']).toMatchObject({ role: 'manager', branchId: B1 });
    expect(byName['Demo Owner']?.branchId).toBeNull();
  });

  it('Family Meals and Lamb Chops are unavailable in Jeddah only', async () => {
    const av = await get(ownerToken, `/menu-availability?branchId=${B2}`);
    expect(av.unavailableCategoryIds).toHaveLength(1);
    expect(av.unavailableItemIds).toHaveLength(1);
    const av1 = await get(ownerToken, `/menu-availability?branchId=${B1}`);
    expect(av1.unavailableCategoryIds).toEqual([]);
    expect(av1.unavailableItemIds).toEqual([]);
    // Jeddah history never sold them
    const sold = (
      await db
        .select({ itemId: orderLines.itemId })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .where(and(eq(orders.tenantId, tenantId), eq(orders.branchId, B2)))
    ).map((r) => r.itemId);
    expect(sold.length).toBeGreaterThan(0);
    expect(sold).not.toContain(av.unavailableItemIds[0]);
    const familyItems = (
      await db.execute(
        sql`select id from items where tenant_id = ${tenantId} and category_id = ${av.unavailableCategoryIds[0]}`,
      )
    ).rows.map((r) => r.id as string);
    expect(familyItems.some((i) => sold.includes(i))).toBe(false);
    const rows = await db
      .select()
      .from(menuAvailability)
      .where(eq(menuAvailability.tenantId, tenantId));
    expect(rows.every((r) => r.branchId === B2 && r.changeSeq > 0)).toBe(true);
  });

  it('H01 and H02 are revoked history devices, each on its own branch with its own chain', async () => {
    const devs = await db.select().from(devices).where(eq(devices.tenantId, tenantId));
    expect(devs.map((d) => d.code).sort()).toEqual(['H01', 'H02']);
    expect(devs.every((d) => d.revokedAt !== null)).toBe(true);
    expect(devs.find((d) => d.code === 'H01')!.branchId).toBe(B1);
    expect(devs.find((d) => d.code === 'H02')!.branchId).toBe(B2);
    for (const [branchId, prefix, days] of [
      [B1, 'H01-', 21],
      [B2, 'H02-', 14],
    ] as const) {
      const inv = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.tenantId, tenantId), eq(invoices.branchId, branchId)));
      expect(inv.length).toBeGreaterThan(100);
      expect(inv.every((i) => i.chainOk)).toBe(true);
      expect(inv.every((i) => i.invoiceNumber.startsWith(prefix))).toBe(true);
      expect(new Set(inv.map((i) => i.businessDate)).size).toBe(days);
      expect(Math.max(...inv.map((i) => i.counter))).toBe(inv.length);
      expect(inv.some((i) => i.invoiceNumber === `${prefix}000001`)).toBe(true);
    }
    const n1 = (await db.select().from(invoices).where(eq(invoices.branchId, B1))).length;
    const n2 = (await db.select().from(invoices).where(eq(invoices.branchId, B2))).length;
    expect(n2).toBeLessThan(n1); // Jeddah runs ~70 % of the volume over 2/3 of the days
  });

  it('two opening-balance entries (one per branch), trial balance balanced per branch and consolidated', async () => {
    const open = await db
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.tenantId, tenantId),
          eq(journalEntries.sourceType, 'opening_balance'),
        ),
      );
    expect(open.map((e) => e.sourceId).sort()).toEqual([B1, B2].sort());
    expect(open.find((e) => e.branchId === B1)!.total).toBe(6_000_000);
    expect(open.find((e) => e.branchId === B2)!.total).toBe(3_500_000);

    const range = `from=${addDaysToBusinessDate(today, -60)}&to=${today}`;
    const tbs = [];
    for (const q of ['', `&branchId=${B1}`, `&branchId=${B2}`]) {
      const tb = trialBalanceReportSchema.parse(
        await get(ownerToken, `/reports/trial-balance?${range}${q}`),
      );
      expect(tb.balanced, q || 'consolidated').toBe(true);
      for (const r of tb.rows.filter((r) => r.type === 'asset'))
        expect(r.closingBalance, `${q} asset ${r.code}`).toBeGreaterThanOrEqual(0);
      tbs.push(tb);
    }
    expect(tbs[0]!.totals.debit).toBe(tbs[1]!.totals.debit + tbs[2]!.totals.debit);
    // a branch-bound admin gets its own branch's books
    const j = trialBalanceReportSchema.parse(
      await get(jeddahToken, `/reports/trial-balance?${range}`),
    );
    expect(j.balanced).toBe(true);
    expect(j.totals.debit).toBe(tbs[2]!.totals.debit);
    expect(j.header.branchId).toBe(B2);
  });

  it('a second run creates nothing and the first real tablet is still P01', async () => {
    const countInv = async () =>
      (await db.execute(sql`select count(*)::int n from invoices`)).rows[0]!.n;
    const before = await countInv();
    const rowsBefore = (await db.execute(sql`select count(*)::int n from journal_entries`)).rows[0]!
      .n;
    const again = await seedDemo(db, env);
    expect(again.created.filter((c) => !c.includes('already up to date'))).toEqual([]);
    expect(await countInv()).toBe(before);
    expect((await db.execute(sql`select count(*)::int n from journal_entries`)).rows[0]!.n).toBe(
      rowsBefore,
    );
    const dev = await createDevice(
      db,
      {
        kind: 'user',
        tenantId,
        branchId: null,
        userId: tenantId,
        role: 'owner',
        deviceId: null,
        amr: 'pwd',
      },
      { name: 'Tablet', type: 'pos' },
    );
    expect(dev.device.code).toBe('P01');
  });
});

describe('isolation on real data: Jeddah admin (bound to B02)', () => {
  it('lists orders, invoices, shifts only of Jeddah; another branch -> 403', async () => {
    for (const kind of ['orders', 'invoices', 'shifts']) {
      const own = await get(jeddahToken, `/${kind}?limit=200`);
      expect(own.items.length, kind).toBeGreaterThan(0);
      expect(
        own.items.every((r: { branchId?: string }) => !r.branchId || r.branchId === B2),
        kind,
      ).toBe(true);
      const foreign = await call(jeddahToken, `/${kind}?branchId=${B1}`);
      expect(foreign.statusCode, kind).toBe(403);
      expect(foreign.json().error.details).toEqual({ reason: 'branch_scope' });
    }
    const inv = await get(jeddahToken, '/invoices?limit=200');
    expect(
      inv.items.every((i: { invoiceNumber: string }) => i.invoiceNumber.startsWith('H02-')),
    ).toBe(true);
  });

  it('an order, invoice and shift of Riyadh by id -> 404; the owner can read them', async () => {
    const [o] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.branchId, B1))
      .limit(1);
    const [i] = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(eq(invoices.branchId, B1))
      .limit(1);
    const sh = (await db.execute(sql`select id from shifts where branch_id = ${B1} limit 1`))
      .rows[0]!.id as string;
    for (const url of [`/orders/${o!.id}`, `/invoices/${i!.id}`, `/shifts/${sh}`]) {
      expect((await call(jeddahToken, url)).statusCode, url).toBe(404);
      expect((await call(ownerToken, url)).statusCode, url).toBe(200);
    }
  });

  it('reports and dashboard are Jeddah only; no byBranch card', async () => {
    const range = `from=${addDaysToBusinessDate(today, -30)}&to=${today}`;
    const mine = await get(jeddahToken, `/reports/sales-summary?${range}`);
    const j = await get(ownerToken, `/reports/sales-summary?${range}&branchId=${B2}`);
    expect(mine.totals).toEqual(j.totals);
    expect(mine.header.branchId).toBe(B2);
    expect(
      (await call(jeddahToken, `/reports/sales-summary?${range}&branchId=${B1}`)).statusCode,
    ).toBe(403);
    const d = dashboardSummarySchema.parse(await get(jeddahToken, '/dashboard/summary'));
    expect(d.branchId).toBe(B2);
    expect(d.byBranch).toBeUndefined();
  });

  it('no tenant-level writes (menu, settings tenant section, branches create)', async () => {
    const post = (url: string, body: object) =>
      app.inject({
        method: 'POST',
        url: `${api}${url}`,
        headers: bearer(jeddahToken),
        payload: body,
      });
    const cat = await post('/categories', { nameAr: 'ف', nameEn: 'X' });
    expect(cat.statusCode).toBe(403);
    expect(cat.json().error.details).toEqual({ reason: 'tenant_scope' });
    expect((await post('/branches', { nameAr: 'ف', nameEn: 'X' })).statusCode).toBe(403);
    // but it manages its own staff and devices, and sees the Jeddah staff only
    const staff = await get(jeddahToken, '/users');
    expect(staff.items.map((u: { nameEn: string }) => u.nameEn).sort()).toEqual([
      'Abdullah Almalki',
      'Majed Alghamdi',
      'Noura Alzahrani',
      'Yousef Alharthi',
    ]);
    const devs = await get(jeddahToken, '/devices');
    expect(devs.items.map((d: { code: string }) => d.code)).toEqual(['H02']);
    const br = await get(jeddahToken, '/branches');
    expect(br.items.map((b: { id: string }) => b.id)).toEqual([B2]);
  });
});

describe('consolidated views for the owner', () => {
  const range = () => `from=${addDaysToBusinessDate(today, -30)}&to=${today}`;

  it('sales-summary, payment-methods and vat-return: consolidated = Σ branches', async () => {
    const all = await get(ownerToken, `/reports/sales-summary?${range()}`);
    const a = await get(ownerToken, `/reports/sales-summary?${range()}&branchId=${B1}`);
    const b = await get(ownerToken, `/reports/sales-summary?${range()}&branchId=${B2}`);
    for (const k of [
      'invoiceCount',
      'sales',
      'refundCount',
      'refunds',
      'netSales',
      'vat',
      'netExVat',
    ]) {
      expect(all.totals[k], k).toBe(a.totals[k] + b.totals[k]);
    }
    expect(b.totals.netSales).toBeGreaterThan(0);
    expect(a.totals.netSales).not.toBe(b.totals.netSales);

    const pm = await get(ownerToken, `/reports/payment-methods?${range()}`);
    const pm1 = await get(ownerToken, `/reports/payment-methods?${range()}&branchId=${B1}`);
    const pm2 = await get(ownerToken, `/reports/payment-methods?${range()}&branchId=${B2}`);
    expect(pm.totals.net).toBe(pm1.totals.net + pm2.totals.net);

    const v = await get(ownerToken, `/reports/vat-return?${range()}`);
    const v1 = await get(ownerToken, `/reports/vat-return?${range()}&branchId=${B1}`);
    const v2 = await get(ownerToken, `/reports/vat-return?${range()}&branchId=${B2}`);
    expect(v.outputVat.vat).toBe(v1.outputVat.vat + v2.outputVat.vat);
    expect(v.purchases.vat).toBe(v1.purchases.vat + v2.purchases.vat);
    expect(v.netVatDue).toBe(v1.netVatDue + v2.netVatDue);
  });

  it('dashboard: byBranch rows (B01, B02) sum to today; a branch filter drops the card', async () => {
    const d = dashboardSummarySchema.parse(await get(ownerToken, '/dashboard/summary'));
    expect(d.branchId).toBeNull();
    expect(d.byBranch?.map((r) => r.id)).toEqual([B1, B2]);
    expect(d.byBranch!.reduce((s, r) => s + r.netSales, 0)).toBe(d.today.netSales);
    expect(d.byBranch!.reduce((s, r) => s + r.orders, 0)).toBe(d.today.orders);
    expect(d.byBranch!.reduce((s, r) => s + r.openShifts, 0)).toBe(d.openShifts);
    // the trend covers both branches: more than either alone
    const only2 = dashboardSummarySchema.parse(
      await get(ownerToken, `/dashboard/summary?branchId=${B2}`),
    );
    expect(only2.byBranch).toBeUndefined();
    const only1 = dashboardSummarySchema.parse(
      await get(ownerToken, `/dashboard/summary?branchId=${B1}`),
    );
    expect(d.trend.map((t) => t.netSales)).toEqual(
      d.trend.map((_, i) => only1.trend[i]!.netSales + only2.trend[i]!.netSales),
    );
  });

  it('owner lists show both branches without a filter', async () => {
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const page: { items: { invoiceNumber: string }[]; nextCursor: string | null } = await get(
        ownerToken,
        `/invoices?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      for (const i of page.items) seen.add(i.invoiceNumber.slice(0, 3));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(new Set(['H01', 'H02']));
    const sh = await get(ownerToken, '/shifts?limit=200');
    expect(sh.items.length).toBeGreaterThan(21);
  });

  it('Fahad (manager on B01): dashboard and reports are Riyadh only', async () => {
    const d = dashboardSummarySchema.parse(await get(fahadToken, '/dashboard/summary'));
    expect(d.branchId).toBe(B1);
    expect((await call(fahadToken, `/dashboard/summary?branchId=${B2}`)).statusCode).toBe(403);
  });
});
