import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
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
