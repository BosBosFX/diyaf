import {
  idParamsSchema,
  openOrdersResponseSchema,
  orderDetailSchema,
  ordersPageSchema,
  ordersQuerySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { deviceAuth, userAuth } from '../../plugins/auth';
import { getOrderDetail, listOpenOrders, listOrders } from './service';

const ordersRoutes: FastifyPluginAsyncZod = async (app) => {
  // Device token (pos or kds). A user token is rejected 403 by requireDevice.
  app.get(
    '/orders/open',
    { preHandler: app.requireDevice, schema: { response: { 200: openOrdersResponseSchema } } },
    async (request) => listOpenOrders(app.db, deviceAuth(request)),
  );

  app.get(
    '/orders',
    {
      preHandler: app.requireRole('owner', 'admin'),
      schema: { querystring: ordersQuerySchema, response: { 200: ordersPageSchema } },
    },
    async (request) => listOrders(app.db, userAuth(request), request.query),
  );

  app.get(
    '/orders/:id',
    {
      preHandler: app.requireRole('owner', 'admin'),
      schema: { params: idParamsSchema, response: { 200: orderDetailSchema } },
    },
    async (request) => getOrderDetail(app.db, userAuth(request), request.params.id),
  );
};

export default ordersRoutes;
