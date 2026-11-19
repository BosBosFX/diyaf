import {
  PUSH_BODY_LIMIT_BYTES,
  pullQuerySchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { deviceAuth } from '../../plugins/auth';
import { assertPushAllowed, pendingOpsOf, push, recordPendingOps } from './push';
import { pull } from './pull';

const syncRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireDevice);

  app.get(
    '/sync/pull',
    { schema: { querystring: pullQuerySchema, response: { 200: pullResponseSchema } } },
    async (request) => {
      const dev = deviceAuth(request);
      await recordPendingOps(app.db, dev, pendingOpsOf(request.headers), request.log);
      return pull(app.db, dev, request.query.cursor);
    },
  );

  app.post(
    '/sync/push',
    {
      bodyLimit: PUSH_BODY_LIMIT_BYTES,
      schema: { body: pushRequestSchema, response: { 200: pushResponseSchema } },
    },
    async (request) => {
      const dev = deviceAuth(request);
      assertPushAllowed(dev, request.body);
      // Decision #78: once the op loop runs the answer is always 200 with per-op results.
      const { response, settled } = await push(app.db, dev, request.body, request.log, request.id);
      // Stored value = reported count minus the ops this request settled (decision #62).
      const reported = pendingOpsOf(request.headers);
      await recordPendingOps(
        app.db,
        dev,
        reported === null ? null : Math.max(0, reported - settled),
        request.log,
      );
      return response;
    },
  );
};

export default syncRoutes;
