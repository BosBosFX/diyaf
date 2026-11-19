import {
  areaDtoSchema,
  areasQuerySchema,
  createAreaBodySchema,
  idParamsSchema,
  listSchema,
  updateAreaBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import { createArea, deleteArea, getArea, listAreas, updateArea } from './service';

const areasRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));

  app.get(
    '/areas',
    { schema: { querystring: areasQuerySchema, response: { 200: listSchema(areaDtoSchema) } } },
    async (request) => ({
      items: await listAreas(app.db, userAuth(request), request.query.branchId),
    }),
  );
  app.get(
    '/areas/:id',
    { schema: { params: idParamsSchema, response: { 200: areaDtoSchema } } },
    async (request) => getArea(app.db, userAuth(request), request.params.id),
  );
  app.post(
    '/areas',
    { schema: { body: createAreaBodySchema, response: { 201: areaDtoSchema } } },
    async (request, reply) =>
      reply.code(201).send(await createArea(app.db, userAuth(request), request.body)),
  );
  app.patch(
    '/areas/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateAreaBodySchema,
        response: { 200: areaDtoSchema },
      },
    },
    async (request) => updateArea(app.db, userAuth(request), request.params.id, request.body),
  );
  app.delete(
    '/areas/:id',
    { schema: { params: idParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      await deleteArea(app.db, userAuth(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
};

export default areasRoutes;
