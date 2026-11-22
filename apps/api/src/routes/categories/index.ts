import {
  createCategoryBodySchema,
  idParamsSchema,
  listSchema,
  categoryDtoSchema,
  updateCategoryBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import {
  createCategory,
  deleteCategory,
  getCategory,
  listCategories,
  updateCategory,
} from './service';
import { tenantLevelWriteGuard } from '../../lib/scope';

const categoriesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));
  app.addHook('onRequest', tenantLevelWriteGuard);
  const tid = (r: Parameters<typeof userAuth>[0]) => userAuth(r).tenantId;

  app.get(
    '/categories',
    { schema: { response: { 200: listSchema(categoryDtoSchema) } } },
    async (request) => ({ items: await listCategories(app.db, tid(request)) }),
  );
  app.get(
    '/categories/:id',
    { schema: { params: idParamsSchema, response: { 200: categoryDtoSchema } } },
    async (request) => getCategory(app.db, tid(request), request.params.id),
  );
  app.post(
    '/categories',
    { schema: { body: createCategoryBodySchema, response: { 201: categoryDtoSchema } } },
    async (request, reply) =>
      reply.code(201).send(await createCategory(app.db, tid(request), request.body)),
  );
  app.patch(
    '/categories/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateCategoryBodySchema,
        response: { 200: categoryDtoSchema },
      },
    },
    async (request) => updateCategory(app.db, tid(request), request.params.id, request.body),
  );
  app.delete(
    '/categories/:id',
    { schema: { params: idParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      await deleteCategory(app.db, tid(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
};

export default categoriesRoutes;
