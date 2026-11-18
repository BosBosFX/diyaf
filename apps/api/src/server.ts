import { buildApp } from './app';
import { runMigrations } from './db/migrate';
import { parseEnv } from './env';

const env = parseEnv();

if (env.RUN_MIGRATIONS) await runMigrations(env.DATABASE_URL);

const app = await buildApp({ env });

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
