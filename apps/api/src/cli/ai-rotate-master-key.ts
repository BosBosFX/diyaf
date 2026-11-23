import { createDb } from '../db/client';
import { parseEnv } from '../env';
import { rotateMasterKey } from '../scripts/ai-rotate-master-key';

// Called unconditionally (several tsup entries share chunks; see seed.ts).
const env = parseEnv();
const { db, pool } = createDb(env.DATABASE_URL);
try {
  const r = await rotateMasterKey(db, env);
  console.log(
    `AI master key rotation: re-encrypted ${r.rotated} key(s) under "${r.to}", skipped ${r.skipped}.`,
  );
  if (r.failed.length > 0) {
    console.error(
      `FAILED to re-encrypt ${r.failed.length} key(s), left unchanged: provider ids ${r.failed.join(', ')}`,
    );
    process.exitCode = 1;
  }
  if (r.skipped > 0)
    console.log(
      'Skipped keys use a master key that is not in AI_MASTER_KEYS: restore it or enter the API key again.',
    );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
