import { UPLOAD_FIELD_NAME, uploadResponseSchema } from '@diyaf/shared';
import fastifyMultipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { userAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { sniffImage, storeUpload } from './service';
import { tenantLevelWriteGuard } from '../../lib/scope';

interface Opts {
  uploadDir: string;
  maxBytes: number;
}

const bad = (details?: unknown) => new AppError('VALIDATION_FAILED', 'Upload rejected', details);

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
      let buf: Buffer;
      try {
        const part = await request.file();
        if (!part || part.fieldname !== UPLOAD_FIELD_NAME) throw bad({ reason: 'missing_file' });
        buf = await part.toBuffer();
      } catch (err) {
        if (err instanceof AppError) throw err;
        const code = (err as { code?: string }).code;
        if (code === 'FST_REQ_FILE_TOO_LARGE')
          throw bad({ reason: 'too_large', maxBytes: opts.maxBytes });
        if (code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') throw bad({ reason: 'missing_file' });
        if (code?.startsWith('FST_')) throw bad();
        throw err;
      }
      const ext = sniffImage(buf);
      if (!ext) throw bad({ reason: 'unsupported_type' });
      const url = await storeUpload(opts.uploadDir, tenantId, buf, ext);
      return reply.code(201).send({ url });
    },
  );
};

export default uploadsRoutes;
