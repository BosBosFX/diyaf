import {
  createExpenseBodySchema,
  expenseDtoSchema,
  expensesPageSchema,
  expensesQuerySchema,
  idParamsSchema,
  REPORT_ROLES,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { createExpense, deleteExpense, getExpense, listExpenses } from './service';

const expensesRoutes: FastifyPluginAsyncZod = async (app) => {
  const guard = app.requireRole(...REPORT_ROLES);

  app.get(
    '/expenses',
    {
      onRequest: guard,
      schema: { querystring: expensesQuerySchema, response: { 200: expensesPageSchema } },
    },
    async (request) => listExpenses(app.db, userAuth(request), request.query),
  );

  app.get(
    '/expenses/:id',
    {
      onRequest: guard,
      schema: { params: idParamsSchema, response: { 200: expenseDtoSchema } },
    },
    async (request) => getExpense(app.db, userAuth(request), request.params.id),
  );

  app.post(
    '/expenses',
    {
      onRequest: guard,
      schema: {
        body: createExpenseBodySchema,
        response: { 200: expenseDtoSchema, 201: expenseDtoSchema },
      },
    },
    async (request, reply) => {
      const { dto, created } = await createExpense(app.db, userAuth(request), request.body);
      return reply.code(created ? 201 : 200).send(dto);
    },
  );

  app.delete(
    '/expenses/:id',
    { onRequest: guard, schema: { params: idParamsSchema } },
    async (request, reply) => {
      await deleteExpense(app.db, userAuth(request), request.params.id);
      return reply.code(204).send();
    },
  );
};

export default expensesRoutes;
