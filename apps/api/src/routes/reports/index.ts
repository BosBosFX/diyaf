import {
  journalQuerySchema,
  REPORT_KIND_ROLES,
  REPORT_RESPONSE_SCHEMAS,
  REPORT_ROLES,
  reportQuerySchema,
  reportsMetaSchema,
  type ReportKind,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import type { Db } from '../../db/client';
import { userAuth, type UserAuth } from '../../plugins/auth';
import {
  getReportsMeta,
  journalReport,
  paymentMethodsReport,
  profitLossReport,
  salesByCategoryReport,
  salesByItemReport,
  salesSummaryReport,
  trialBalanceReport,
  vatReturnReport,
} from './service';

type Runner<Q> = (db: Db, auth: UserAuth, q: Q) => Promise<unknown>;

const reportsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/reports/meta',
    {
      onRequest: app.requireRole(...REPORT_ROLES),
      schema: { response: { 200: reportsMetaSchema } },
    },
    async (request) => getReportsMeta(app.db, userAuth(request)),
  );

  /** One GET /reports/<kind>; the guard comes from REPORT_KIND_ROLES (decision #110). */
  function report<S extends z.ZodType>(kind: ReportKind, querystring: S, run: Runner<z.output<S>>) {
    app.get(
      `/reports/${kind}`,
      {
        onRequest: app.requireRole(...REPORT_KIND_ROLES[kind]),
        schema: { querystring, response: { 200: REPORT_RESPONSE_SCHEMAS[kind] } },
      },
      async (request) => run(app.db, userAuth(request), request.query as z.output<S>) as never,
    );
  }

  report('sales-summary', reportQuerySchema, salesSummaryReport);
  report('sales-by-item', reportQuerySchema, salesByItemReport);
  report('sales-by-category', reportQuerySchema, salesByCategoryReport);
  report('payment-methods', reportQuerySchema, paymentMethodsReport);
  report('vat-return', reportQuerySchema, vatReturnReport);
  report('journal', journalQuerySchema, journalReport);
  report('trial-balance', reportQuerySchema, trialBalanceReport);
  report('profit-loss', reportQuerySchema, profitLossReport);
};

export default reportsRoutes;
