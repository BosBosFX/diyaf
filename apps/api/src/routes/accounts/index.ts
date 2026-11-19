import { accountsListSchema, accountsQuerySchema, REPORT_ROLES } from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { listAccounts } from './service';

const accountsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/accounts',
    {
      onRequest: app.requireRole(...REPORT_ROLES),
      schema: { querystring: accountsQuerySchema, response: { 200: accountsListSchema } },
    },
    async (request) => listAccounts(app.db, userAuth(request), request.query),
  );
};

export default accountsRoutes;
