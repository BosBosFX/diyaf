import {
  branchFilterQuerySchema,
  createUserBodySchema,
  idParamsSchema,
  listSchema,
  staffAdminDtoSchema,
  updateUserBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import { createUser, deleteUser, getUser, listUsers, updateUser } from './service';

const usersRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));

  app.get(
    '/users',
    {
      schema: {
        querystring: branchFilterQuerySchema,
        response: { 200: listSchema(staffAdminDtoSchema) },
      },
    },
    async (request) => ({
      items: await listUsers(app.db, userAuth(request), request.query.branchId),
    }),
  );
  app.get(
    '/users/:id',
    { schema: { params: idParamsSchema, response: { 200: staffAdminDtoSchema } } },
    async (request) => getUser(app.db, userAuth(request), request.params.id),
  );
  app.post(
    '/users',
    { schema: { body: createUserBodySchema, response: { 201: staffAdminDtoSchema } } },
    async (request, reply) =>
      reply.code(201).send(await createUser(app.db, userAuth(request), request.body)),
  );
  app.patch(
    '/users/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateUserBodySchema,
        response: { 200: staffAdminDtoSchema },
      },
    },
    async (request) => updateUser(app.db, userAuth(request), request.params.id, request.body),
  );
  app.delete(
    '/users/:id',
    { schema: { params: idParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      await deleteUser(app.db, userAuth(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
};

export default usersRoutes;
