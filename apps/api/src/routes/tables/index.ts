import {
  tableDtoSchema,
  tablesQuerySchema,
  createTableBodySchema,
  idParamsSchema,
  listSchema,
  updateTableBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import { createTable, deleteTable, getTable, listTables, updateTable } from './service';

const tablesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));

  app.get(
    '/tables',
    { schema: { querystring: tablesQuerySchema, response: { 200: listSchema(tableDtoSchema) } } },
    async (request) => ({
      items: await listTables(
        app.db,
        userAuth(request),
        request.query.branchId,
        request.query.areaId,
      ),
    }),
  );
  app.get(
    '/tables/:id',
    { schema: { params: idParamsSchema, response: { 200: tableDtoSchema } } },
    async (request) => getTable(app.db, userAuth(request), request.params.id),
  );
  app.post(
    '/tables',
    { schema: { body: createTableBodySchema, response: { 201: tableDtoSchema } } },
    async (request, reply) =>
      reply.code(201).send(await createTable(app.db, userAuth(request), request.body)),
  );
  app.patch(
    '/tables/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateTableBodySchema,
        response: { 200: tableDtoSchema },
      },
    },
    async (request) => updateTable(app.db, userAuth(request), request.params.id, request.body),
  );
  app.delete(
    '/tables/:id',
    { schema: { params: idParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      await deleteTable(app.db, userAuth(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
};

export default tablesRoutes;
