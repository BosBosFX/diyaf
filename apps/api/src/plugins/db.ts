import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { createDb, type Db } from '../db/client';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
  }
}

export interface DbPluginOpts {
  databaseUrl: string;
  /** Inject an existing db (the caller owns its lifecycle). */
  db?: Db;
}

export default fp(async function dbPlugin(app: FastifyInstance, opts: DbPluginOpts) {
  if (opts.db) {
    app.decorate('db', opts.db);
    return;
  }
  const { db, pool } = createDb(opts.databaseUrl);
  app.decorate('db', db);
  app.addHook('onClose', async () => {
    await pool.end();
  });
});
