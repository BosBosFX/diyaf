import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { DEPLOY_ENVS } from '@diyaf/shared';
import { z } from 'zod';
import type { Env } from '../../env';

const VERSION = process.env.npm_package_version ?? '0.0.0';

const healthRoutes: FastifyPluginAsyncZod<{ env: Env }> = async (app, opts) => {
  app.get(
    '/health',
    {
      schema: {
        response: {
          200: z.object({
            status: z.literal('ok'),
            db: z.enum(['ok', 'down']),
            version: z.string(),
            deployEnv: z.enum(DEPLOY_ENVS),
            time: z.string(),
          }),
        },
      },
    },
    async () => {
      let db: 'ok' | 'down' = 'ok';
      try {
        await app.db.execute(sql`select 1`);
      } catch {
        db = 'down';
      }
      return {
        status: 'ok' as const,
        db,
        version: VERSION,
        deployEnv: opts.env.DEPLOY_ENV,
        time: new Date().toISOString(),
      };
    },
  );
};

export default healthRoutes;
