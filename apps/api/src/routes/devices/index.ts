import {
  DEFAULT_PIH,
  createDeviceBodySchema,
  createDeviceResponseSchema,
  deviceAdminDtoSchema,
  branchFilterQuerySchema,
  deviceMeResponseSchema,
  deviceStaffResponseSchema,
  listSchema,
} from '@diyaf/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createDevice, getDeviceMe, listDevices, listDeviceStaff, revokeDevice } from './service';
import { deviceAuth, userAuth } from '../../plugins/auth';

const backOffice = ['owner', 'admin'] as const;

const devicesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/devices',
    {
      preHandler: app.requireRole(...backOffice),
      schema: { body: createDeviceBodySchema, response: { 201: createDeviceResponseSchema } },
    },
    async (request, reply) => {
      const result = await createDevice(app.db, userAuth(request), request.body);
      return reply.code(201).send({
        device: result.device,
        deviceToken: result.deviceToken,
        invoiceChain: { lastCounter: 0, lastHash: DEFAULT_PIH },
      });
    },
  );

  app.get(
    '/devices',
    {
      preHandler: app.requireRole(...backOffice),
      schema: {
        querystring: branchFilterQuerySchema,
        response: { 200: listSchema(deviceAdminDtoSchema) },
      },
    },
    async (request) => ({
      items: await listDevices(app.db, userAuth(request), request.query.branchId),
    }),
  );

  app.post(
    '/devices/:id/revoke',
    {
      preHandler: app.requireRole(...backOffice),
      schema: {
        params: z.object({ id: z.string().uuid() }),
        response: { 200: deviceAdminDtoSchema },
      },
    },
    async (request) => revokeDevice(app.db, userAuth(request), request.params.id),
  );

  app.get(
    '/device/me',
    { preHandler: app.requireDevice, schema: { response: { 200: deviceMeResponseSchema } } },
    async (request) => getDeviceMe(app.db, deviceAuth(request)),
  );

  app.get(
    '/device/staff',
    { preHandler: app.requireDevice, schema: { response: { 200: deviceStaffResponseSchema } } },
    async (request) => ({ items: await listDeviceStaff(app.db, deviceAuth(request)) }),
  );
};

export default devicesRoutes;
