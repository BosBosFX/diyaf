import {
  ACCOUNTING_REPORT_ROLES,
  openingBalanceStateSchema,
  putOpeningBalanceBodySchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { resolveBranchId } from '../../lib/scope';
import { userAuth } from '../../plugins/auth';
import { loadState, putOpeningBalance } from './service';

const query = z.object({ branchId: z.string().uuid().optional() });

const openingBalancesRoutes: FastifyPluginAsyncZod = async (app) => {
  const guard = app.requireRole(...ACCOUNTING_REPORT_ROLES);

  app.get(
    '/opening-balances',
    {
      onRequest: guard,
      schema: { querystring: query, response: { 200: openingBalanceStateSchema } },
    },
    async (request) => {
      const auth = userAuth(request);
      const branchId = await resolveBranchId(app.db, auth, request.query.branchId);
      return loadState(app.db, auth.tenantId, branchId);
    },
  );

  app.put(
    '/opening-balances',
    {
      onRequest: guard,
      schema: {
        querystring: query,
        body: putOpeningBalanceBodySchema,
        response: { 200: openingBalanceStateSchema },
      },
    },
    async (request) => {
      const auth = userAuth(request);
      const branchId = await resolveBranchId(app.db, auth, request.query.branchId);
      return putOpeningBalance(app.db, auth, branchId, request.body);
    },
  );
};

export default openingBalancesRoutes;
