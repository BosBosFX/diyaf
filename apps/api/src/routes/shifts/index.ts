import {
  idParamsSchema,
  shiftDetailSchema,
  shiftsPageSchema,
  shiftsQuerySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { getShiftDetail, listShifts } from './service';

const shiftsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/shifts',
    {
      preHandler: app.requireRole('owner', 'admin'),
      schema: { querystring: shiftsQuerySchema, response: { 200: shiftsPageSchema } },
    },
    async (request) => listShifts(app.db, userAuth(request), request.query),
  );

  app.get(
    '/shifts/:id',
    {
      preHandler: app.requireRole('owner', 'admin'),
      schema: { params: idParamsSchema, response: { 200: shiftDetailSchema } },
    },
    async (request) => getShiftDetail(app.db, userAuth(request), request.params.id),
  );
};

export default shiftsRoutes;
