import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Db } from './db/client';
import { parseEnv, type Env } from './env';
import aiPlugin from './ai/plugin';
import authPlugin from './plugins/auth';
import dbPlugin from './plugins/db';
import platformAuthPlugin from './plugins/platform-auth';
import errorsPlugin from './plugins/errors';
import accountsRoutes from './routes/accounts';
import aiRoutes from './routes/ai';
import authRoutes from './routes/auth';
import areasRoutes from './routes/areas';
import branchesRoutes from './routes/branches';
import categoriesRoutes from './routes/categories';
import dashboardRoutes from './routes/dashboard';
import deviceRoutes from './routes/devices';
import expensesRoutes from './routes/expenses';
import healthRoutes from './routes/health';
import invoicesRoutes from './routes/invoices';
import itemsRoutes from './routes/items';
import kdsRoutes from './routes/kds';
import menuAvailabilityRoutes from './routes/menu-availability';
import modifierGroupsRoutes from './routes/modifier-groups';
import openingBalancesRoutes from './routes/opening-balances';
import ordersRoutes from './routes/orders';
import platformRoutes from './routes/platform';
import reportsRoutes from './routes/reports';
import settingsRoutes from './routes/settings';
import shiftsRoutes from './routes/shifts';
import stationsRoutes from './routes/stations';
import syncRoutes from './routes/sync';
import tablesRoutes from './routes/tables';
import uploadsRoutes from './routes/uploads';
import usersRoutes from './routes/users';

export interface BuildAppOpts {
  env?: Env;
  /** Inject a db (tests); otherwise a pool is created from env.DATABASE_URL. */
  db?: Db;
  logger?: boolean;
  /** Per-minute limits; tests raise these. */
  rateLimit?: { login?: number; pin?: number; platformLogin?: number };
}

export async function buildApp(opts: BuildAppOpts = {}): Promise<FastifyInstance> {
  const env = opts.env ?? parseEnv();
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            // §21.2: a provider key must never reach a log line.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                '*.apiKey',
                '*.api_key',
                '*.key',
              ],
              censor: '[redacted]',
            },
          },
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
  await app.register(aiPlugin, { env });
  await app.register(authPlugin, { jwtSecret: env.JWT_SECRET });
  await app.register(platformAuthPlugin, {
    secret: env.PLATFORM_JWT_SECRET,
    accessTtl: env.PLATFORM_ACCESS_TOKEN_TTL,
  });

  // Uploaded images: public, no listing (ARCHITECTURE §3.3 "Uploads"). Outside /api/v1.
  const uploadDir = path.resolve(env.UPLOAD_DIR);
  mkdirSync(uploadDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: uploadDir,
    prefix: '/uploads/',
    list: false,
    index: false,
    dotfiles: 'deny',
    cacheControl: false,
    setHeaders: (res) => {
      res.header('Cache-Control', 'public, max-age=31536000, immutable');
      res.header('X-Content-Type-Options', 'nosniff');
    },
  });

  await app.register(
    async (api) => {
      await api.register(healthRoutes, { env });
      await api.register(platformRoutes, {
        prefix: '/platform',
        env,
        uploadDir,
        rateLimit: {
          platformLogin: opts.rateLimit?.platformLogin ?? env.PLATFORM_LOGIN_RATE_LIMIT,
        },
      });
      await api.register(authRoutes, {
        env,
        rateLimit: { ...opts.rateLimit, login: opts.rateLimit?.login ?? env.LOGIN_RATE_LIMIT },
      });
      await api.register(deviceRoutes);
      await api.register(settingsRoutes);
      await api.register(branchesRoutes);
      await api.register(menuAvailabilityRoutes);
      await api.register(stationsRoutes);
      await api.register(categoriesRoutes);
      await api.register(itemsRoutes);
      await api.register(modifierGroupsRoutes);
      await api.register(areasRoutes);
      await api.register(tablesRoutes);
      await api.register(usersRoutes);
      await api.register(uploadsRoutes, { uploadDir, maxBytes: env.UPLOAD_MAX_BYTES });
      await api.register(syncRoutes);
      await api.register(ordersRoutes);
      await api.register(invoicesRoutes);
      await api.register(kdsRoutes);
      await api.register(shiftsRoutes);
      await api.register(accountsRoutes);
      await api.register(expensesRoutes);
      await api.register(reportsRoutes);
      await api.register(dashboardRoutes);
      await api.register(aiRoutes);
      await api.register(openingBalancesRoutes);
    },
    { prefix: '/api/v1' },
  );

  return app;
}
