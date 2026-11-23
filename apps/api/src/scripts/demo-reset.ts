import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { createDb } from '../db/client';
import { runMigrations } from '../db/migrate';
import type { Env } from '../env';
import { bootstrapPlatformAdmin } from './platform-bootstrap';
import { DEMO_SLUG, seedDemo, type SeedResult } from '../seed';

export type DemoResetRefusal =
  'production_environment' | 'production_unconfirmed' | 'foreign_tenants';

export class DemoResetRefusedError extends Error {
  constructor(readonly reason: DemoResetRefusal) {
    super(
      reason === 'production_environment'
        ? 'demo reset refused: DEPLOY_ENV=production never runs the demo reset'
        : reason === 'production_unconfirmed'
          ? 'demo reset refused: NODE_ENV=production needs DEMO_RESET_CONFIRM=yes'
          : 'demo reset refused: the database holds a tenant other than the demo tenant',
    );
    this.name = 'DemoResetRefusedError';
  }
}

export interface DemoResetResult extends SeedResult {
  removedUploadDirs: number;
}

/** Platform AI tables kept across the wipe (§21.10, #192), in FK order. */
const AI_KEEP_TABLES = ['ai_providers', 'ai_models', 'ai_platform_settings'] as const;
/** Columns that point at a platform admin: the admin is re-created with a new id after the seed. */
const ADMIN_COLUMNS = new Set(['key_set_by', 'updated_by']);
type AiSnapshot = Record<(typeof AI_KEEP_TABLES)[number], Record<string, unknown>[]>;

/** Reads the platform AI configuration (incl. the ENCRYPTED provider key) before the schema is reset. */
async function snapshotAiConfig(pool: pg.Pool): Promise<AiSnapshot | null> {
  const snap: AiSnapshot = { ai_providers: [], ai_models: [], ai_platform_settings: [] };
  for (const table of AI_KEEP_TABLES) {
    const found = await pool.query<{ t: string | null }>(`select to_regclass($1) as t`, [
      `public.${table}`,
    ]);
    if (!found.rows[0]?.t) return null;
    snap[table] = (await pool.query(`select * from ${table}`)).rows;
  }
  return snap;
}

/** Re-inserts the snapshot into the freshly migrated schema (columns that no longer exist are skipped). */
async function restoreAiConfig(pool: pg.Pool, snap: AiSnapshot): Promise<void> {
  for (const table of AI_KEEP_TABLES) {
    const cols = (
      await pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`,
        [table],
      )
    ).rows.map((c) => c.column_name);
    for (const row of snap[table]) {
      const entries = Object.entries(row).filter(([k]) => cols.includes(k));
      const names = entries.map(([k]) => `"${k}"`).join(', ');
      const params = entries.map(([k, v]) => (ADMIN_COLUMNS.has(k) ? null : v));
      const slots = entries.map((_, i) => `$${i + 1}`).join(', ');
      await pool.query(`insert into ${table} (${names}) values (${slots})`, params);
    }
  }
}

/** Recovery: re-applies a snapshot file written by a failed demo reset. */
export async function restoreAiConfigFromFile(pool: pg.Pool, file: string): Promise<void> {
  await restoreAiConfig(pool, JSON.parse(await readFile(file, 'utf8')) as AiSnapshot);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Wipe the whole database and the tenant upload dirs, migrate, seed the demo tenant. */
export async function demoReset(env: Env, opts: { confirmed: boolean }): Promise<DemoResetResult> {
  if (env.DEPLOY_ENV === 'production') throw new DemoResetRefusedError('production_environment');
  if (env.NODE_ENV === 'production' && !opts.confirmed)
    throw new DemoResetRefusedError('production_unconfirmed');

  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const exists = await pool.query<{ t: string | null }>(
      `select to_regclass('public.tenants') as t`,
    );
    // Console-made tenants on the demo environment are disposable (#164).
    if (exists.rows[0]?.t && env.DEPLOY_ENV !== 'demo') {
      const foreign = await pool.query(`select 1 from tenants where slug <> $1 limit 1`, [
        DEMO_SLUG,
      ]);
      if (foreign.rowCount) throw new DemoResetRefusedError('foreign_tenants');
    }

    const aiSnapshot = exists.rows[0]?.t ? await snapshotAiConfig(pool) : null;
    // The snapshot holds the ENCRYPTED provider key: persist it (0600) before the wipe so a failed restore loses nothing.
    const snapshotPath = aiSnapshot
      ? path.join(tmpdir(), `diyaf-ai-config-${process.pid}-${Date.now()}.json`)
      : null;
    if (aiSnapshot && snapshotPath)
      await writeFile(snapshotPath, JSON.stringify(aiSnapshot), { mode: 0o600 });

    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('drop schema if exists drizzle cascade');
      await client.query('drop schema if exists public cascade');
      await client.query('create schema public');
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    await runMigrations(env.DATABASE_URL);
    // The OpenAI key lives in the DB: carry the platform AI configuration over (providers, models, settings).
    if (aiSnapshot && snapshotPath) {
      try {
        await restoreAiConfig(pool, aiSnapshot);
        await rm(snapshotPath, { force: true });
      } catch (err) {
        throw new Error(
          `AI config restore failed (${(err as Error).message}). The saved snapshot is at ${snapshotPath}: after fixing the cause, re-run the restore with restoreAiConfigFromFile(pool, '${snapshotPath}') (apps/api/src/scripts/demo-reset.ts) and delete the file.`,
          { cause: err },
        );
      }
    }

    // Only UUID-named dirs directly under UPLOAD_DIR (tenant uploads); nothing else is touched.
    let removedUploadDirs = 0;
    const entries = await readdir(env.UPLOAD_DIR, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.isDirectory() && UUID_RE.test(e.name)) {
        await rm(path.join(env.UPLOAD_DIR, e.name), { recursive: true, force: true });
        removedUploadDirs++;
      }
    }

    const seeded = await seedDemo(db, env);
    // The drop removed the platform tables: re-create the admin from env (#164).
    await bootstrapPlatformAdmin(db, env);
    return { ...seeded, removedUploadDirs };
  } finally {
    await pool.end();
  }
}
