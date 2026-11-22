import {
  platformAuditPageSchema,
  platformAuditQuerySchema,
  type PlatformAuditEntry,
} from '@diyaf/shared';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { platformAuditLog, tenants } from '../../db/schema';
import { makeIdCursor, parseIdCursor } from '../../lib/cursor';

const nextDay = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x;
};

const auditRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requirePlatformAdmin);

  app.get(
    '/audit',
    {
      schema: { querystring: platformAuditQuerySchema, response: { 200: platformAuditPageSchema } },
    },
    async (request) => {
      const q = request.query;
      const after = parseIdCursor(q.cursor);
      const rows = await app.db
        .select({ a: platformAuditLog, tenantNameEn: tenants.nameEn })
        .from(platformAuditLog)
        .leftJoin(tenants, eq(tenants.id, platformAuditLog.tenantId))
        .where(
          and(
            q.tenantId ? eq(platformAuditLog.tenantId, q.tenantId) : undefined,
            q.action ? eq(platformAuditLog.action, q.action) : undefined,
            q.actorId ? eq(platformAuditLog.actorAdminId, q.actorId) : undefined,
            q.from ? gte(platformAuditLog.at, new Date(`${q.from}T00:00:00Z`)) : undefined,
            q.to ? lt(platformAuditLog.at, nextDay(q.to)) : undefined,
            after ? sql`${platformAuditLog.id} < ${after}` : undefined,
          ),
        )
        .orderBy(desc(platformAuditLog.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const items: PlatformAuditEntry[] = page.map(({ a, tenantNameEn }) => ({
        id: a.id,
        at: a.at.toISOString(),
        actorId: a.actorAdminId,
        actorEmail: a.actorEmail,
        action: a.action as PlatformAuditEntry['action'],
        tenantId: a.tenantId,
        tenantNameEn: tenantNameEn ?? null,
        targetType: a.targetType as PlatformAuditEntry['targetType'],
        targetId: a.targetId,
        before: a.before ?? null,
        after: a.after ?? null,
        requestId: a.requestId,
        ip: a.ip,
      }));
      const last = page[page.length - 1];
      request.platformAudit = { action: 'audit.list', after: q };
      return { items, nextCursor: rows.length > q.limit && last ? makeIdCursor(last.a.id) : null };
    },
  );
};

export default auditRoutes;
