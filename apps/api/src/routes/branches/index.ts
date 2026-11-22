import {
  branchAdminDtoSchema,
  branchesListSchema,
  createBranchBodySchema,
  idParamsSchema,
  updateBranchBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { createBranch, getBranch, listBranches, updateBranch } from './service';

const branchesRoutes: FastifyPluginAsyncZod = async (app) => {
  const readGuard = app.requireRole('owner', 'admin', 'manager');
  const writeGuard = app.requireRole('owner', 'admin');

  app.get(
    '/branches',
    { onRequest: readGuard, schema: { response: { 200: branchesListSchema } } },
    async (request) => listBranches(app.db, userAuth(request)),
  );
  app.get(
    '/branches/:id',
    {
      onRequest: readGuard,
      schema: { params: idParamsSchema, response: { 200: branchAdminDtoSchema } },
    },
    async (request) => getBranch(app.db, userAuth(request), request.params.id),
  );
  app.post(
    '/branches',
    {
      onRequest: writeGuard,
      schema: { body: createBranchBodySchema, response: { 201: branchAdminDtoSchema } },
    },
    async (request, reply) =>
      reply.code(201).send(await createBranch(app.db, userAuth(request), request.body)),
  );
  app.patch(
    '/branches/:id',
    {
      onRequest: writeGuard,
      schema: {
        params: idParamsSchema,
        body: updateBranchBodySchema,
        response: { 200: branchAdminDtoSchema },
      },
    },
    async (request) => updateBranch(app.db, userAuth(request), request.params.id, request.body),
  );
};

export default branchesRoutes;
