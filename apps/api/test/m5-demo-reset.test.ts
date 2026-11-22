import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newId } from '@diyaf/shared';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { tenants } from '../src/db/schema';
import { parseEnv, type Env } from '../src/env';
import { DemoResetRefusedError, demoReset } from '../src/scripts/demo-reset';
import { createDevice } from '../src/routes/devices/service';
import { DEMO_SLUG, seedDemo } from '../src/seed';
import { TEST_DATABASE_URL } from './config';

/** M5.3 (§14.4): demo reset on its own database and upload dir (never the shared test DB). */
const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_m5reset_test`;
const url = (() => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const uploadDir = mkdtempSync(path.join(tmpdir(), 'diyaf-reset-uploads-'));

let db: Db;
let pool: { end: () => Promise<void> };
let env: Env;

const adminQuery = async (q: string) => {
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  try {
    await c.query(q);
  } finally {
    await c.end();
  }
};

async function one<T>(q: ReturnType<typeof sql>): Promise<T> {
  return (await db.execute(q)).rows[0] as T;
}

beforeAll(async () => {
  await adminQuery(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await adminQuery(`CREATE DATABASE "${dbName}"`);
  await runMigrations(url);
  env = parseEnv({ ...process.env, DATABASE_URL: url, UPLOAD_DIR: uploadDir });
  ({ db, pool } = createDb(url));
}, 120_000);

afterAll(async () => {
  await pool.end();
  rmSync(uploadDir, { recursive: true, force: true });
  await adminQuery(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
});

const refusal = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DemoResetRefusedError);
  return (err as DemoResetRefusedError).reason;
};

describe('demoReset', () => {
  it('refuses in production without confirmation', async () => {
    const prod = { ...env, NODE_ENV: 'production' as const };
    expect(await refusal(demoReset(prod, { confirmed: false }))).toBe('production_unconfirmed');
  });

  it('wipes and reseeds: one demo tenant, H01/H02 revoked, device code P01 again, old upload dirs gone', async () => {
    const first = await seedDemo(db, env);
    const auth = {
      kind: 'user' as const,
      tenantId: first.tenantId,
      branchId: null,
      userId: newId(),
      role: 'owner' as const,
      deviceId: null,
      amr: 'pwd' as const,
    };
    const d1 = await createDevice(db, auth, { name: 'Tablet', type: 'pos' });
    expect(d1.device.code).toBe('P01');
    const d2 = await createDevice(db, auth, { name: 'Tablet 2', type: 'pos' });
    expect(d2.device.code).toBe('P02');

    // an old tenant's upload dir (UUID name) goes; other entries stay
    const staleDir = path.join(uploadDir, newId());
    mkdirSync(staleDir, { recursive: true });
    writeFileSync(path.join(staleDir, 'x.webp'), 'x');
    writeFileSync(path.join(uploadDir, 'keep.txt'), 'keep');
    mkdirSync(path.join(uploadDir, 'not-a-uuid'));

    const res = await demoReset(env, { confirmed: true });
    expect(res.removedUploadDirs).toBeGreaterThanOrEqual(2); // the stale one + the old demo tenant's
    expect(existsSync(staleDir)).toBe(false);
    expect(existsSync(path.join(uploadDir, 'keep.txt'))).toBe(true);
    expect(existsSync(path.join(uploadDir, 'not-a-uuid'))).toBe(true);
    expect(existsSync(path.join(uploadDir, res.tenantId))).toBe(true);

    expect((await one<{ n: number }>(sql`select count(*)::int as n from tenants`)).n).toBe(1);
    expect((await one<{ slug: string }>(sql`select slug from tenants`)).slug).toBe(DEMO_SLUG);
    // only the seed-only revoked history device H01 (#134); the first real tablet is still P01
    const devs = (await db.execute(sql`select code, revoked_at from devices`)).rows as {
      code: string;
      revoked_at: Date | null;
    }[];
    expect(devs.map((d) => d.code).sort()).toEqual(['H01', 'H02']);
    expect(devs.every((d) => d.revoked_at !== null)).toBe(true);
    const again = await createDevice(
      db,
      { ...auth, tenantId: res.tenantId },
      { name: 'Tablet', type: 'pos' },
    );
    expect(again.device.code).toBe('P01');
  }, 240_000);

  it('works in production when confirmed', async () => {
    const prod = { ...env, NODE_ENV: 'production' as const };
    const res = await demoReset(prod, { confirmed: true });
    expect(res.created.some((c) => c.startsWith('tenant'))).toBe(true);
  }, 240_000);

  it('refuses when a non-demo tenant exists, and wipes nothing', async () => {
    await db.insert(tenants).values({
      id: newId(),
      slug: 'real-customer',
      nameAr: 'عميل',
      nameEn: 'Real customer',
      vatNumber: '300000000000003',
    });
    expect(await refusal(demoReset(env, { confirmed: true }))).toBe('foreign_tenants');
    expect((await one<{ n: number }>(sql`select count(*)::int as n from tenants`)).n).toBe(2);
  });

  it('M14 (#164): DEPLOY_ENV=production refuses, even confirmed; nothing is wiped', async () => {
    const prod = { ...env, DEPLOY_ENV: 'production' as const };
    expect(await refusal(demoReset(prod, { confirmed: true }))).toBe('production_environment');
    expect((await one<{ n: number }>(sql`select count(*)::int as n from tenants`)).n).toBe(2);
  });

  it('M14 (#164): DEPLOY_ENV=demo skips the foreign-tenant check and re-creates the platform admin', async () => {
    const demo = {
      ...env,
      DEPLOY_ENV: 'demo' as const,
      PLATFORM_ADMIN_EMAIL: 'root@platform.test',
      PLATFORM_ADMIN_PASSWORD: 'Platform-Pass-123',
    };
    const res = await demoReset(demo, { confirmed: true });
    expect(res.created.some((c) => c.startsWith('tenant'))).toBe(true);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from tenants`)).n).toBe(1);
    const admins = (await db.execute(sql`select email from platform_admins`)).rows as {
      email: string;
    }[];
    expect(admins.map((a) => a.email)).toEqual(['root@platform.test']);
    const dev = await db.execute(sql`select count(*)::int as n from devices where code = 'P01'`);
    expect((dev.rows[0] as { n: number }).n).toBe(0); // the first real tablet is still P01
  }, 240_000);

  it('works on an empty database (no tables yet)', async () => {
    await db.execute(sql`drop schema drizzle cascade`);
    await db.execute(sql`drop schema public cascade`);
    await db.execute(sql`create schema public`);
    const res = await demoReset(env, { confirmed: true });
    expect(res.credentials.length).toBeGreaterThan(0);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from tenants`)).n).toBe(1);
  }, 240_000);
});
