import {
  branchAvailabilitySchema,
  branchQuerySchema,
  setAvailabilityBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { getAvailability, setAvailability } from './service';

const menuAvailabilityRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));

  app.get(
    '/menu-availability',
    { schema: { querystring: branchQuerySchema, response: { 200: branchAvailabilitySchema } } },
    async (request) => getAvailability(app.db, userAuth(request), request.query.branchId),
  );
  app.put(
    '/menu-availability',
    {
      schema: {
        querystring: branchQuerySchema,
        body: setAvailabilityBodySchema,
        response: { 200: branchAvailabilitySchema },
      },
    },
    async (request) =>
      setAvailability(app.db, userAuth(request), request.query.branchId, request.body),
  );
};

export default menuAvailabilityRoutes;
