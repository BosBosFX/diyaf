import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

const VERSION = process.env.npm_package_version ?? '0.0.0';

const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/health',
    {
      schema: {
        response: {
          200: z.object({
            status: z.literal('ok'),
            db: z.enum(['ok', 'down']),
            version: z.string(),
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
      return { status: 'ok' as const, db, version: VERSION, time: new Date().toISOString() };
    },
  );
};

export default healthRoutes;
