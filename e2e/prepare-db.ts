// Recreates the isolated e2e database, migrates and seeds the demo tenant. Never touches the dev DB.
import { execFileSync } from 'node:child_process';
import pg from 'pg';

export const E2E_DB_URL =
  process.env.E2E_DATABASE_URL ?? 'postgres://diyaf:diyaf@localhost:5432/diyaf_e2e';

const url = new URL(E2E_DB_URL);
const name = url.pathname.slice(1);
if (!name.endsWith('_e2e')) throw new Error(`refusing to reset "${name}"`);
const admin = new URL(url);
admin.pathname = '/postgres';
const c = new pg.Client({ connectionString: admin.toString() });
await c.connect();
await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
await c.query(`CREATE DATABASE "${name}"`);
await c.end();
const env = { ...process.env, DATABASE_URL: E2E_DB_URL };
execFileSync('npm', ['run', 'db:migrate', '-w', '@diyaf/api'], { env, stdio: 'inherit' });
execFileSync('npm', ['run', 'db:seed', '-w', '@diyaf/api'], { env, stdio: 'inherit' });
