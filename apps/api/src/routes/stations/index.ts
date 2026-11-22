import {
  createStationBodySchema,
  idParamsSchema,
  listSchema,
  stationDtoSchema,
  updateStationBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userAuth } from '../../plugins/auth';
import { createStation, deleteStation, getStation, listStations, updateStation } from './service';
import { tenantLevelWriteGuard } from '../../lib/scope';

const stationsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));
  app.addHook('onRequest', tenantLevelWriteGuard);
  const tid = (r: Parameters<typeof userAuth>[0]) => userAuth(r).tenantId;

  app.get(
    '/stations',
    { schema: { response: { 200: listSchema(stationDtoSchema) } } },
    async (request) => ({ items: await listStations(app.db, tid(request)) }),
  );
  app.get(
    '/stations/:id',
    { schema: { params: idParamsSchema, response: { 200: stationDtoSchema } } },
    async (request) => getStation(app.db, tid(request), request.params.id),
  );
  app.post(
    '/stations',
    { schema: { body: createStationBodySchema, response: { 201: stationDtoSchema } } },
    async (request, reply) =>
      reply.code(201).send(await createStation(app.db, tid(request), request.body)),
  );
  app.patch(
    '/stations/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateStationBodySchema,
        response: { 200: stationDtoSchema },
      },
    },
    async (request) => updateStation(app.db, tid(request), request.params.id, request.body),
  );
  app.delete(
    '/stations/:id',
    { schema: { params: idParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      await deleteStation(app.db, tid(request), request.params.id);
      return reply.code(204).send(null);
    },
  );
};

export default stationsRoutes;
