import { createDb } from '../db/client';
import { assertSeedPasswordsSafe, parseEnv } from '../env';
import { seedDemo } from '../seed';
import { printSeedResult } from './print';

// Called unconditionally: with several tsup entries the code lives in shared chunks, so an
// `import.meta.url === argv[1]` guard would never fire in dist.
const env = parseEnv();
try {
  assertSeedPasswordsSafe(env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
const { db, pool } = createDb(env.DATABASE_URL);
try {
  printSeedResult(await seedDemo(db, env), env);
} finally {
  await pool.end();
}
