import {
  createModifierBodySchema,
  createModifierGroupBodySchema,
  idParamsSchema,
  listSchema,
  modifierDtoSchema,
  modifierGroupAdminDtoSchema,
  updateModifierBodySchema,
  updateModifierGroupBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import {
  createGroup,
  createModifier,
  deleteGroup,
  deleteModifier,
  getGroup,
  listGroups,
  listModifiers,
  updateGroup,
  updateModifier,
} from './service';
import { tenantLevelWriteGuard } from '../../lib/scope';

const modifierGroupsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));
  app.addHook('onRequest', tenantLevelWriteGuard);
  const tid = (r: Parameters<typeof userAuth>[0]) => userAuth(r).tenantId;
  const noContent = { 204: z.null() };

  app.get(
    '/modifier-groups',
    { schema: { response: { 200: listSchema(modifierGroupAdminDtoSchema) } } },
    async (request) => ({ items: await listGroups(app.db, tid(request)) }),
  );
  app.get(
    '/modifier-groups/:id',
    { schema: { params: idParamsSchema, response: { 200: modifierGroupAdminDtoSchema } } },
    async (request) => getGroup(app.db, tid(request), request.params.id),
  );
  app.post(
    '/modifier-groups',
    {
      schema: {
        body: createModifierGroupBodySchema,
        response: { 201: modifierGroupAdminDtoSchema },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await createGroup(app.db, tid(request), request.body)),
  );
  app.patch(
    '/modifier-groups/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateModifierGroupBodySchema,
        response: { 200: modifierGroupAdminDtoSchema },
      },
    },
    async (request) => updateGroup(app.db, tid(request), request.params.id, request.body),
  );
  app.delete(
    '/modifier-groups/:id',
    { schema: { params: idParamsSchema, response: noContent } },
    async (request, reply) => {
      await deleteGroup(app.db, tid(request), request.params.id);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/modifier-groups/:id/modifiers',
    { schema: { params: idParamsSchema, response: { 200: listSchema(modifierDtoSchema) } } },
    async (request) => ({
      items: await listModifiers(app.db, tid(request), request.params.id),
    }),
  );
  app.post(
    '/modifier-groups/:id/modifiers',
    {
      schema: {
        params: idParamsSchema,
        body: createModifierBodySchema,
        response: { 201: modifierDtoSchema },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await createModifier(app.db, tid(request), request.params.id, request.body)),
  );
  app.patch(
    '/modifiers/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateModifierBodySchema,
        response: { 200: modifierDtoSchema },
      },
    },
    async (request) => updateModifier(app.db, tid(request), request.params.id, request.body),
  );
  app.delete(
    '/modifiers/:id',
    { schema: { params: idParamsSchema, response: noContent } },
    async (request, reply) => {
      await deleteModifier(app.db, tid(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
};

export default modifierGroupsRoutes;
