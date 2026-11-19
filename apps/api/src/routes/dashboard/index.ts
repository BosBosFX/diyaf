import { dashboardQuerySchema, dashboardSummarySchema, REPORT_ROLES } from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { dashboardSummary } from './service';

const dashboardRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/dashboard/summary',
    {
      onRequest: app.requireRole(...REPORT_ROLES),
      schema: { querystring: dashboardQuerySchema, response: { 200: dashboardSummarySchema } },
    },
    async (request) => dashboardSummary(app.db, userAuth(request), request.query.branchId),
  );
};

export default dashboardRoutes;
