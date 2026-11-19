import { branchQuerySchema, settingsDtoSchema, updateSettingsBodySchema } from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { getSettings, updateSettings } from './service';

const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireRole('owner', 'admin'));

  app.get(
    '/settings',
    { schema: { querystring: branchQuerySchema, response: { 200: settingsDtoSchema } } },
    async (request) => getSettings(app.db, userAuth(request), request.query.branchId),
  );
  app.patch(
    '/settings',
    {
      schema: {
        querystring: branchQuerySchema,
        body: updateSettingsBodySchema,
        response: { 200: settingsDtoSchema },
      },
    },
    async (request) =>
      updateSettings(app.db, userAuth(request), request.query.branchId, request.body),
  );
};

export default settingsRoutes;
