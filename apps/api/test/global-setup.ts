import { rmSync } from 'node:fs';
import pg from 'pg';
import { runMigrations } from '../src/db/migrate';
import { TEST_DATABASE_URL, TEST_UPLOAD_DIR } from './config';

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const admin = new URL(TEST_DATABASE_URL);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Creates a fresh per-run database, applies all migrations (proves they apply cleanly), drops it at the end. */
export default async function setup() {
  const dbName = new URL(TEST_DATABASE_URL).pathname.slice(1);
  if (!dbName.endsWith('_test')) throw new Error(`refusing to reset non-test database "${dbName}"`);
  await withAdmin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await c.query(`CREATE DATABASE "${dbName}"`);
  });
  await runMigrations(TEST_DATABASE_URL);
  return async () => {
    rmSync(TEST_UPLOAD_DIR, { recursive: true, force: true });
    await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`));
  };
}
