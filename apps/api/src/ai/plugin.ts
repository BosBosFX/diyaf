import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Env } from '../env';
import { createAiHost, type AiHost } from './gateway';

declare module 'fastify' {
  interface FastifyInstance {
    /** M16: the AI gateway host (provider registry, credential resolver, master keys, limits). */
    ai: AiHost;
  }
}

/** Decorates `app.ai`. Needs `app.db` (register after the db plugin). */
export default fp(async function aiPlugin(app: FastifyInstance, opts: { env: Env }) {
  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => app.log.info(obj, msg),
    warn: (obj: Record<string, unknown>, msg: string) => app.log.warn(obj, msg),
    error: (obj: Record<string, unknown>, msg: string) => app.log.error(obj, msg),
  };
  app.decorate('ai', createAiHost(app.db, opts.env, logger));
});
