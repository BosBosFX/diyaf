import { createDb } from '../db/client';
import { assertSeedPasswordsSafe, parseEnv } from '../env';
import { bootstrapPlatformAdmin } from '../scripts/platform-bootstrap';
import { seedDemo } from '../seed';
import { printSeedResult } from './print';

// Called unconditionally: with several tsup entries the code lives in shared chunks, so an
// `import.meta.url === argv[1]` guard would never fire in dist.
const env = parseEnv();
try {
  if (env.DEPLOY_ENV === 'production')
    throw new Error('seed refused: DEPLOY_ENV=production never contains the demo tenant');
  assertSeedPasswordsSafe(env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
const { db, pool } = createDb(env.DATABASE_URL);
try {
  printSeedResult(await seedDemo(db, env), env);
  const admin = await bootstrapPlatformAdmin(db, env);
  if (admin !== 'skipped') console.log(`platform admin: ${admin}`);
} finally {
  await pool.end();
}
