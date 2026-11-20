import { createDb } from '../db/client';
import { assertSeedPasswordsSafe, parseEnv } from '../env';
import { DemoResetRefusedError, demoReset } from '../scripts/demo-reset';
import { printSeedResult } from './print';

const env = parseEnv();
const confirmed = env.NODE_ENV !== 'production' || process.env.DEMO_RESET_CONFIRM === 'yes';
try {
  assertSeedPasswordsSafe(env);
  const res = await demoReset(env, { confirmed });
  console.log(`Demo data reset (removed ${res.removedUploadDirs} old upload dir(s)).`);
  printSeedResult(res, env);
  const { pool } = createDb(env.DATABASE_URL);
  try {
    const t = await pool.query('select count(*)::int as n from tenants');
    const d = await pool.query('select count(*)::int as n from devices');
    console.log(
      `\nReset complete: tenants=${t.rows[0].n}, devices=${d.rows[0].n}, next device code P01`,
    );
  } finally {
    await pool.end();
  }
} catch (err) {
  if (err instanceof DemoResetRefusedError) console.error(err.message);
  else console.error((err as Error).message);
  process.exit(1);
}
