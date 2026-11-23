import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptApiKey, encryptApiKey, parseMasterKeys } from '../src/ai/key-store';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import {
  aiModels,
  aiPlatformSettings,
  aiProviders,
  tenantAiConfig,
  tenants,
} from '../src/db/schema';
import { parseEnv, type Env } from '../src/env';
import { demoReset } from '../src/scripts/demo-reset';
import { seedAiPlatform } from '../src/seed/ai';
import { seedDemo } from '../src/seed';
import { TEST_DATABASE_URL } from './config';
import { TEST_MASTER_KEYS } from './ai-helpers';

/** §21.10: `demo:reset` keeps the platform AI configuration (incl. the encrypted key) across the wipe. */
const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_aireset_test`;
const url = (() => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const uploadDir = mkdtempSync(path.join(tmpdir(), 'diyaf-aireset-uploads-'));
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

beforeAll(async () => {
  await adminQuery(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await adminQuery(`CREATE DATABASE "${dbName}"`);
  await runMigrations(url);
  env = parseEnv({
    ...process.env,
    DATABASE_URL: url,
    UPLOAD_DIR: uploadDir,
    AI_MASTER_KEYS: TEST_MASTER_KEYS,
    AI_MASTER_KEY_ACTIVE: 't1',
  });
  ({ db, pool } = createDb(url));
}, 120_000);
afterAll(async () => {
  await pool.end();
  rmSync(uploadDir, { recursive: true, force: true });
  await adminQuery(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
});

describe('seedAiPlatform', () => {
  it('is idempotent and never overwrites edited prices; production gets no fake provider', async () => {
    const a = await seedAiPlatform(db, { includeFake: false });
    expect(a.fakeModelId).toBeNull();
    expect((await db.select().from(aiProviders)).map((p) => p.slug)).toEqual(['openai']);
    await db
      .update(aiModels)
      .set({ inputPriceMicrosPerM: 9_999_999 })
      .where(eq(aiModels.modelId, 'gpt-6-luna'));
    const b = await seedAiPlatform(db, { includeFake: true });
    expect(b.fakeModelId).not.toBeNull();
    await seedAiPlatform(db, { includeFake: true });
    expect((await db.select().from(aiProviders)).length).toBe(2);
    expect((await db.select().from(aiModels)).length).toBe(4);
    expect(
      (await db.select().from(aiModels).where(eq(aiModels.modelId, 'gpt-6-luna')))[0]
        ?.inputPriceMicrosPerM,
    ).toBe(9_999_999);
    const [s] = await db.select().from(aiPlatformSettings);
    expect(s).toMatchObject({
      id: 1,
      defaultMonthlyCapMicros: 5_000_000,
      warnThresholdBp: 8000,
      newTenantsEnabled: false,
    });
    const [sol] = await db.select().from(aiModels).where(eq(aiModels.modelId, 'gpt-6.2-sol'));
    expect(s?.defaultModelId).toBe(sol?.id);
    await db
      .update(aiModels)
      .set({ inputPriceMicrosPerM: 100_000 })
      .where(eq(aiModels.modelId, 'gpt-6-luna'));
  });
});

describe('demoReset keeps the platform AI configuration', () => {
  it('providers (incl. the encrypted key), models, prices and settings survive; tenant data is wiped; the demo tenant is re-pointed at the fake model', async () => {
    const first = await seedDemo(db, env);
    const master = parseMasterKeys(TEST_MASTER_KEYS, 't1');
    const [openai] = await db.select().from(aiProviders).where(eq(aiProviders.slug, 'openai'));
    const enc = encryptApiKey(master, openai!.id, 'sk-demo-reset-key-0001');
    await db
      .update(aiProviders)
      .set({ ...enc, keySetAt: new Date() })
      .where(eq(aiProviders.id, openai!.id));
    await db
      .update(aiModels)
      .set({ outputPriceMicrosPerM: 11_000_000 })
      .where(eq(aiModels.modelId, 'gpt-6.2-sol'));
    await db.update(aiPlatformSettings).set({ defaultMonthlyCapMicros: 6_000_000 });
    const modelsBefore = (await db.select().from(aiModels))
      .map((m) => [m.id, m.modelId, m.outputPriceMicrosPerM])
      .sort();

    await demoReset(env, { confirmed: true });
    ({ db, pool } = createDb(url)); // demoReset closed its own pool; ours stayed valid, but be explicit
    const [after] = await db.select().from(aiProviders).where(eq(aiProviders.slug, 'openai'));
    expect(after?.id).toBe(openai?.id);
    expect(after).toMatchObject({
      keyMasterId: 't1',
      keyLast4: '0001',
      keyFingerprint: enc.keyFingerprint,
      keySetBy: null,
    });
    expect(decryptApiKey(master, after!.id, after!)).toBe('sk-demo-reset-key-0001');
    expect(
      (await db.select().from(aiModels))
        .map((m) => [m.id, m.modelId, m.outputPriceMicrosPerM])
        .sort(),
    ).toEqual(modelsBefore);
    const [s] = await db.select().from(aiPlatformSettings);
    expect(s?.defaultMonthlyCapMicros).toBe(6_000_000);
    expect(s?.defaultModelId).not.toBeNull();
    expect((await db.select().from(aiProviders)).length).toBe(2); // no duplicates from the re-seed

    const [t] = await db.select().from(tenants);
    expect(t?.id).not.toBe(first.tenantId); // tenant data was wiped
    const [cfg] = await db.select().from(tenantAiConfig).where(eq(tenantAiConfig.tenantId, t!.id));
    const [fake] = await db.select().from(aiModels).where(eq(aiModels.modelId, 'fake-1'));
    expect(cfg).toMatchObject({ enabled: true, modelId: fake?.id });
  }, 240_000);
});
