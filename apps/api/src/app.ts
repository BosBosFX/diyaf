import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyRateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Db } from './db/client';
import { parseEnv, type Env } from './env';
import authPlugin from './plugins/auth';
import dbPlugin from './plugins/db';
import errorsPlugin from './plugins/errors';
import authRoutes from './routes/auth';
import deviceRoutes from './routes/devices';
import healthRoutes from './routes/health';

export interface BuildAppOpts {
  env?: Env;
  /** Inject a db (tests); otherwise a pool is created from env.DATABASE_URL. */
  db?: Db;
  logger?: boolean;
  /** Per-minute limits; tests raise these. */
  rateLimit?: { login?: number; pin?: number };
}

export async function buildApp(opts: BuildAppOpts = {}): Promise<FastifyInstance> {
  const env = opts.env ?? parseEnv();
  const app = Fastify({
    logger: opts.logger === false ? false : { level: env.LOG_LEVEL },
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
    trustProxy: env.TRUST_PROXY as FastifyServerOptions['trustProxy'],
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  await app.register(errorsPlugin);
  if (env.CORS_ORIGIN) {
    await app.register(fastifyCors, {
      origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    });
  }
  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: () => {
      const err = new Error('Too many requests') as Error & { statusCode: number };
      err.statusCode = 429;
      return err;
    },
  });
  await app.register(dbPlugin, { databaseUrl: env.DATABASE_URL, db: opts.db });
  await app.register(authPlugin, { jwtSecret: env.JWT_SECRET });

  await app.register(
    async (api) => {
      await api.register(healthRoutes);
      await api.register(authRoutes, { env, rateLimit: opts.rateLimit });
      await api.register(deviceRoutes);
    },
    { prefix: '/api/v1' },
  );

  return app;
}
