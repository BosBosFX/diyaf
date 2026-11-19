import {
  idParamsSchema,
  invoiceDetailSchema,
  invoicesPageSchema,
  invoicesQuerySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { getInvoiceDetail, listInvoices } from './service';

const invoicesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));

  app.get(
    '/invoices',
    { schema: { querystring: invoicesQuerySchema, response: { 200: invoicesPageSchema } } },
    async (request) => listInvoices(app.db, userAuth(request), request.query),
  );

  app.get(
    '/invoices/:id',
    { schema: { params: idParamsSchema, response: { 200: invoiceDetailSchema } } },
    async (request) => getInvoiceDetail(app.db, userAuth(request), request.params.id),
  );
};

export default invoicesRoutes;
