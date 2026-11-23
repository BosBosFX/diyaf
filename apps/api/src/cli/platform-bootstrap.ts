import { createDb } from '../db/client';
import { parseEnv } from '../env';
import { bootstrapPlatformAdmin } from '../scripts/platform-bootstrap';
import { seedAiPlatform } from '../seed/ai';

// Called unconditionally (several tsup entries share chunks; see seed.ts).
const env = parseEnv();
const { db, pool } = createDb(env.DATABASE_URL);
try {
  const outcome = await bootstrapPlatformAdmin(db, env);
  console.log(`platform admin: ${outcome}`);
  // M16 (§21.10): the platform AI configuration (providers, models, defaults); production has no fake provider.
  const ai = await seedAiPlatform(db, { includeFake: env.DEPLOY_ENV !== 'production' });
  console.log(`platform AI: default model ${ai.defaultModelId ? 'set' : 'not set'}`);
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
