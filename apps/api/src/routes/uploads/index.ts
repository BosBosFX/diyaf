import { uploadResponseSchema } from '@diyaf/shared';
import fastifyMultipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { readImageUpload, storeUpload } from './service';
import { tenantLevelWriteGuard } from '../../lib/scope';

interface Opts {
  uploadDir: string;
  maxBytes: number;
}

const uploadsRoutes: FastifyPluginAsyncZod<Opts> = async (app, opts) => {
  await app.register(fastifyMultipart, {
    limits: { fileSize: opts.maxBytes, files: 1, fields: 0 },
  });
  // Authenticate before the body is read.
  app.addHook('onRequest', app.requireRole('owner', 'admin'));
  app.addHook('onRequest', tenantLevelWriteGuard);

  app.post(
    '/uploads',
    { schema: { response: { 201: uploadResponseSchema } } },
    async (request, reply) => {
      const { tenantId } = userAuth(request);
      const { buf, ext } = await readImageUpload(request, opts.maxBytes);
      const url = await storeUpload(opts.uploadDir, tenantId, buf, ext);
      return reply.code(201).send({ url });
    },
  );
};

export default uploadsRoutes;
