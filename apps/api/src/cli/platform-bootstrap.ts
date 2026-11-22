import { createDb } from '../db/client';
import { parseEnv } from '../env';
import { bootstrapPlatformAdmin } from '../scripts/platform-bootstrap';

// Called unconditionally (several tsup entries share chunks; see seed.ts).
const env = parseEnv();
const { db, pool } = createDb(env.DATABASE_URL);
try {
  const outcome = await bootstrapPlatformAdmin(db, env);
  console.log(`platform admin: ${outcome}`);
  if (outcome === 'skipped')
    console.log(
      'Set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD (12+ chars, not a SEED_* password in production).',
    );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
