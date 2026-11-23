import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newId, type AiStreamEvent } from '@diyaf/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { parseEnv, type Env } from '../src/env';
import { seedDemo } from '../src/seed';
import { TEST_DATABASE_URL } from './config';
import { bearer } from './helpers';
import { api } from './m1-helpers';

export const TEST_MASTER_KEYS = `t1:${Buffer.alloc(32, 7).toString('base64')}`;

/** A seeded two-branch demo tenant in its own database (the demo tenant runs on the fake model). */
export interface DemoCtx {
  app: FastifyInstance;
  db: Db;
  env: Env;
  tenantId: string;
  B1: string;
  B2: string;
  tokens: { owner: string; manager: string; jeddah: string };
  close: () => Promise<void>;
}

export async function createDemoCtx(
  label: string,
  envOverrides: Record<string, string> = {},
): Promise<DemoCtx> {
  const dbName = `${new URL(TEST_DATABASE_URL).pathname.slice(1).replace(/_test$/, '')}_${label}_test`;
  const urlFor = (name: string) => {
    const u = new URL(TEST_DATABASE_URL);
    u.pathname = `/${name}`;
    return u.toString();
  };
  const admin = async <T>(fn: (c: pg.Client) => Promise<T>) => {
    const c = new pg.Client({ connectionString: urlFor('postgres') });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  };
  await admin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await c.query(`CREATE DATABASE "${dbName}"`);
  });
  const dbUrl = urlFor(dbName);
  await runMigrations(dbUrl);
  const uploadDir = mkdtempSync(path.join(tmpdir(), `diyaf-${label}-uploads-`));
  const env = parseEnv({
    ...process.env,
    DATABASE_URL: dbUrl,
    UPLOAD_DIR: uploadDir,
    AI_MASTER_KEYS: TEST_MASTER_KEYS,
    AI_MASTER_KEY_ACTIVE: 't1',
    AI_ASK_RATE_LIMIT: '1000',
    ...envOverrides,
  });
  const { db, pool } = createDb(dbUrl);
  const seeded = await seedDemo(db, env);
  // a fresh database has no planner statistics (autovacuum has not run): the item aggregates would crawl
  await db.execute(sql`analyze`);
  const app = await buildApp({
    env,
    db,
    logger: false,
    rateLimit: { login: 1000, pin: 1000, platformLogin: 1000 },
  });
  await app.ready();
  const login = async (email: string, password: string) => {
    const res = await app.inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email, password },
    });
    return (res.json() as { accessToken: string }).accessToken;
  };
  return {
    app,
    db,
    env,
    tenantId: seeded.tenantId,
    B1: seeded.branchId,
    B2: seeded.branch2Id,
    tokens: {
      owner: await login(env.SEED_OWNER_EMAIL, env.SEED_OWNER_PASSWORD),
      manager: await login('manager@diyaf.demo', env.SEED_MANAGER_PASSWORD),
      jeddah: await login('jeddah@diyaf.demo', env.SEED_MANAGER_PASSWORD),
    },
    close: async () => {
      await app.close();
      await pool.end();
      rmSync(uploadDir, { recursive: true, force: true });
      await admin((c) => c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`));
    },
  };
}

export function parseSse(body: string): AiStreamEvent[] {
  const out: AiStreamEvent[] = [];
  for (const block of body.split('\n\n')) {
    const data = block.split('\n').find((l) => l.startsWith('data: '));
    if (data) out.push(JSON.parse(data.slice(6)) as AiStreamEvent);
  }
  return out;
}

export interface AskOpts {
  id?: string;
  history?: { role: 'user' | 'assistant'; text: string }[];
  branchId?: string | null;
  locale?: 'ar' | 'en';
}

export async function ask(app: FastifyInstance, token: string, question: string, o: AskOpts = {}) {
  const res = await app.inject({
    method: 'POST',
    url: `${api}/ai/ask`,
    headers: bearer(token),
    payload: {
      id: o.id ?? newId(),
      question,
      history: o.history ?? [],
      branchId: o.branchId ?? null,
      locale: o.locale ?? 'en',
    },
  });
  const events = res.headers['content-type']?.toString().startsWith('text/event-stream')
    ? parseSse(res.body)
    : [];
  return {
    res,
    events,
    text: events.flatMap((e) => (e.type === 'delta' ? [e.text] : [])).join(''),
  };
}
