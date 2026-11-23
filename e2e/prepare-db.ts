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
// Pin the seed credentials to what the specs log in with (e2e/support: DEMO_* ?? SEED_* ?? default).
// db:seed runs with --env-file-if-exists=../../.env; set variables win over that file, so a developer's
// own SEED_* values in .env never leak into the isolated e2e DB.
const pick = (k: string, fallback: string) =>
  process.env[`DEMO_${k}`] ?? process.env[`SEED_${k}`] ?? fallback;
const env = {
  ...process.env,
  DATABASE_URL: E2E_DB_URL,
  SEED_OWNER_EMAIL: pick('OWNER_EMAIL', 'owner@diyaf.demo'),
  SEED_OWNER_PASSWORD: pick('OWNER_PASSWORD', 'Diyaf@2026'),
  SEED_MANAGER_PASSWORD: pick('MANAGER_PASSWORD', 'Manager@2026'),
  SEED_MANAGER_PIN: pick('MANAGER_PIN', '2468'),
  SEED_CASHIER_PIN: pick('CASHIER_PIN', '1234'),
  SEED_KITCHEN_PIN: pick('KITCHEN_PIN', '5678'),
  // M16 platform-console specs sign in with these (seed runs the platform bootstrap)
  PLATFORM_ADMIN_EMAIL: 'e2e-admin@diyaf.test',
  PLATFORM_ADMIN_PASSWORD: 'E2e-platform-admin-2026',
  PLATFORM_ADMIN_RESET_PASSWORD: 'yes',
};
execFileSync('npm', ['run', 'db:migrate', '-w', '@diyaf/api'], { env, stdio: 'inherit' });
execFileSync('npm', ['run', 'db:seed', '-w', '@diyaf/api'], { env, stdio: 'inherit' });
