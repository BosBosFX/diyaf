import { existsSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pullResponseSchema, type PullResponse } from '@diyaf/shared';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { parseEnv } from '../src/env';
import { buildApp } from '../src/app';
import { seedDemo, DEMO_SLUG } from '../src/seed';
import { TEST_DATABASE_URL } from './config';
import { api } from './m1-helpers';

/** M1.5a: seeds a fresh database (own DB, own UPLOAD_DIR) twice and checks the result. */

const REF_TABLES = [
  'tenants',
  'branches',
  'users',
  'kitchen_stations',
  'categories',
  'items',
  'modifier_groups',
  'modifiers',
  'item_modifier_groups',
  'areas',
  'tables',
  'menu_availability',
];
const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_seed_test`;
const seedUrl = (() => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const uploadDir = mkdtempSync(path.join(tmpdir(), 'diyaf-seed-uploads-'));

let db: Db;
let pool: { end: () => Promise<void> };
let env: ReturnType<typeof parseEnv>;
let first: Awaited<ReturnType<typeof seedDemo>>;

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of REF_TABLES) {
    const r = await db.execute(sql.raw(`select count(*)::int as n from ${t}`));
    out[t] = (r.rows[0] as { n: number }).n;
  }
  return out;
}

async function rowSeqs() {
  const out: Record<string, unknown> = {};
  for (const t of REF_TABLES.filter((x) => x !== 'tenants')) {
    out[t] = (
      await db.execute(sql.raw(`select id, change_seq, version from ${t} order by id`))
    ).rows;
  }
  return out;
}

beforeAll(async () => {
  const admin = new URL(seedUrl);
  admin.pathname = '/postgres';
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await c.query(`CREATE DATABASE "${dbName}"`);
  await c.end();
  await runMigrations(seedUrl);
  env = parseEnv({ ...process.env, DATABASE_URL: seedUrl, UPLOAD_DIR: uploadDir });
  ({ db, pool } = createDb(seedUrl));
  first = await seedDemo(db, env);
}, 120_000);

afterAll(async () => {
  await pool.end();
  rmSync(uploadDir, { recursive: true, force: true });
  const admin = new URL(seedUrl);
  admin.pathname = '/postgres';
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await c.end();
});

describe('db:seed', () => {
  it('is idempotent: a second and third run change nothing', async () => {
    const before = await counts();
    const seqBefore = await rowSeqs();
    const second = await seedDemo(db, env);
    const third = await seedDemo(db, env);
    expect(await counts()).toEqual(before);
    expect(second.tenantId).toBe(first.tenantId);
    expect(third.created.filter((c) => !c.includes('already up to date'))).toEqual([]);
    // no row is rewritten, so devices with a cursor download nothing (note: sync_seq itself does advance per run)
    expect(await rowSeqs()).toEqual(seqBefore);
  });

  it('seeds the documented volumes', async () => {
    const c = await counts();
    expect(c.items).toBe(34);
    expect(c.categories).toBe(7);
    expect(c.modifier_groups).toBe(7);
    expect(c.tables).toBe(24); // M13: 14 Riyadh + 10 Jeddah
    expect(c.branches).toBe(2);
    expect(c.tenants).toBe(1);
  });

  it.each(REF_TABLES.filter((t) => t !== 'tenants'))(
    '%s: every row has change_seq > 0',
    async (t) => {
      const r = await db.execute(
        sql.raw(`select count(*)::int as n from ${t} where change_seq <= 0`),
      );
      expect((r.rows[0] as { n: number }).n).toBe(0);
    },
  );

  it('every item price is an integer > 0 and every image file exists in UPLOAD_DIR', async () => {
    const rows = (await db.execute(sql`select name_en, price, image_url from items`)).rows as {
      name_en: string;
      price: number;
      image_url: string | null;
    }[];
    expect(rows).toHaveLength(34);
    let withImage = 0;
    for (const r of rows) {
      const price = Number(r.price);
      expect(Number.isInteger(price) && price > 0, `${r.name_en} price ${r.price}`).toBe(true);
      if (!r.image_url) continue; // images are optional per item; the file check applies when set
      withImage++;
      const file = path.join(uploadDir, r.image_url.replace(/^\/uploads\//, ''));
      expect(existsSync(file), `${r.image_url} -> ${file}`).toBe(true);
    }
    expect(withImage).toBeGreaterThan(20);
  });

  it('Chicken Kabsa exists with a VAT-inclusive halala price', async () => {
    const r = (
      await db.execute(sql`select price, vat_rate_bp from items where name_en = 'Chicken Kabsa'`)
    ).rows as {
      price: number;
      vat_rate_bp: number;
    }[];
    expect(r).toHaveLength(1);
    expect(r[0]!.vat_rate_bp).toBe(1500);
  });

  it('a full pull with a device token returns the seeded menu, staff with pinHash, never email/passwordHash', async () => {
    const app = await buildApp({ env, db, logger: false });
    await app.ready();
    try {
      const login = await app.inject({
        method: 'POST',
        url: `${api}/auth/login`,
        payload: { email: env.SEED_OWNER_EMAIL, password: env.SEED_OWNER_PASSWORD },
      });
      expect(login.statusCode).toBe(200);
      const { accessToken } = login.json() as { accessToken: string };
      const dev = await app.inject({
        method: 'POST',
        url: `${api}/devices`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { name: 'Seed POS', type: 'pos' },
      });
      expect(dev.statusCode).toBe(201);
      const token = (dev.json() as { deviceToken: string }).deviceToken;
      const res = await app.inject({
        method: 'GET',
        url: `${api}/sync/pull`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as PullResponse;
      expect(pullResponseSchema.safeParse(body).success).toBe(true);
      expect(body.reset).toBe(true);
      const e = body.entities;
      expect(e.items).toHaveLength(34);
      expect(e.categories).toHaveLength(7);
      expect(e.modifierGroups).toHaveLength(7);
      expect(e.tables).toHaveLength(14);
      expect(e.tenant).toHaveLength(1);
      expect(e.users.length).toBeGreaterThanOrEqual(4);
      for (const u of e.users) {
        if (u.role !== 'owner') expect(u.pinHash, u.nameEn).toMatch(/^\$2[aby]\$/);
      }
      expect(res.body).not.toMatch(/passwordHash|password_hash|"email"|owner@diyaf\.demo/);
      expect(e.items.every((i) => Number.isInteger(i.price) && i.price > 0)).toBe(true);
      expect(DEMO_SLUG).toBe('demo');
    } finally {
      await app.close();
    }
  });
});
