import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Env } from '../../env';
import { writeAudit } from '../../lib/platform-audit';
import { AppError } from '../../plugins/errors';
import type { PlatformAuditAction, PlatformAuditTargetType } from '@diyaf/shared';
import platformAuthRoutes from './auth';
import auditRoutes from './audit';
import platformAiRoutes from './ai';
import tenantsRoutes from './tenants';

interface Opts {
  env: Env;
  uploadDir: string;
  rateLimit?: { platformLogin?: number };
}

/** The only cross-tenant surface of the API (ARCHITECTURE §20.1/§20.2). Registered at /api/v1/platform. */
const platformRoutes: FastifyPluginAsyncZod<Opts> = async (app, opts) => {
  const host = opts.env.PLATFORM_HOST?.trim().toLowerCase();
  // First hook: before auth, so the console's existence is not revealed on other hosts (#163).
  app.addHook('onRequest', async (request) => {
    if (!host) return;
    const h = request.hostname.toLowerCase();
    if (h !== host && h.replace(/:\d+$/, '') !== host)
      throw new AppError('NOT_FOUND', 'Route not found');
  });

  // Reads are audited after a 2xx (written before the response is sent, so a served read always
  // has its audit row). Writes insert their row inside their own transaction.
  app.addHook('onSend', async (request, reply, payload) => {
    const draft = request.platformAudit;
    if (draft && reply.statusCode >= 200 && reply.statusCode < 300) {
      request.platformAudit = null;
      await writeAudit(app.db, request, {
        action: draft.action as PlatformAuditAction,
        tenantId: draft.tenantId,
        targetType: draft.targetType as PlatformAuditTargetType | null | undefined,
        targetId: draft.targetId,
        after: draft.after,
      });
    }
    return payload;
  });

  const { env, uploadDir, rateLimit } = opts;
  await app.register(platformAuthRoutes, { env, rateLimit });
  await app.register(tenantsRoutes, { env, uploadDir });
  await app.register(auditRoutes);
  await app.register(platformAiRoutes);
};

export default platformRoutes;
