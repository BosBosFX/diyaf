import {
  createItemBodySchema,
  idParamsSchema,
  itemAdminDtoSchema,
  itemsQuerySchema,
  listSchema,
  setItemModifierGroupsBodySchema,
  updateItemBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import {
  createItem,
  deleteItem,
  getItem,
  listItems,
  setItemModifierGroups,
  updateItem,
} from './service';
import { tenantLevelWriteGuard } from '../../lib/scope';

const itemsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));
  app.addHook('onRequest', tenantLevelWriteGuard);
  const tid = (r: Parameters<typeof userAuth>[0]) => userAuth(r).tenantId;

  app.get(
    '/items',
    {
      schema: { querystring: itemsQuerySchema, response: { 200: listSchema(itemAdminDtoSchema) } },
    },
    async (request) => ({
      items: await listItems(app.db, tid(request), request.query.categoryId),
    }),
  );
  app.get(
    '/items/:id',
    { schema: { params: idParamsSchema, response: { 200: itemAdminDtoSchema } } },
    async (request) => getItem(app.db, tid(request), request.params.id),
  );
  app.post(
    '/items',
    { schema: { body: createItemBodySchema, response: { 201: itemAdminDtoSchema } } },
    async (request, reply) =>
      reply.code(201).send(await createItem(app.db, tid(request), request.body)),
  );
  app.patch(
    '/items/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateItemBodySchema,
        response: { 200: itemAdminDtoSchema },
      },
    },
    async (request) => updateItem(app.db, tid(request), request.params.id, request.body),
  );
  app.delete(
    '/items/:id',
    { schema: { params: idParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      await deleteItem(app.db, tid(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
  app.put(
    '/items/:id/modifier-groups',
    {
      schema: {
        params: idParamsSchema,
        body: setItemModifierGroupsBodySchema,
        response: { 200: itemAdminDtoSchema },
      },
    },
    async (request) => setItemModifierGroups(app.db, tid(request), request.params.id, request.body),
  );
};

export default itemsRoutes;
