import { pullQuerySchema, pullResponseSchema } from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { deviceAuth } from '../../plugins/auth';
import { pull } from './pull';

const syncRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireDevice);

  app.get(
    '/sync/pull',
    { schema: { querystring: pullQuerySchema, response: { 200: pullResponseSchema } } },
    async (request) => pull(app.db, deviceAuth(request), request.query.cursor),
  );
};

export default syncRoutes;
