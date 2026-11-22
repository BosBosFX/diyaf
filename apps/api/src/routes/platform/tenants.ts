import {
  createTenantBodySchema,
  createTenantResponseSchema,
  idParamsSchema,
  newId,
  ownerPasswordResetParamsSchema,
  ownerPasswordResetResponseSchema,
  platformTenantDetailSchema,
  platformTenantsPageSchema,
  platformTenantsQuerySchema,
  reactivateTenantBodySchema,
  suspendTenantBodySchema,
  tenantUsageSchema,
  updatePlatformTenantBodySchema,
} from '@diyaf/shared';
import fastifyMultipart from '@fastify/multipart';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { nextChangeSeq } from '../../db/change-seq';
import { refreshTokens, tenants, users } from '../../db/schema';
import type { Env } from '../../env';
import { invalidateAccessCache } from '../../lib/access';
import { assertOwnUpload, defined } from '../../lib/crud';
import { hashPassword } from '../../lib/passwords';
import { writeAudit } from '../../lib/platform-audit';
import { generateTempPassword } from '../../lib/temp-password';
import { AppError } from '../../plugins/errors';
import { publishDomainEvent } from '../../services/events';
import { provisionTenant } from '../../services/provision-tenant';
import { readImageUpload, storeUpload } from '../uploads/service';
import {
  loadDetail,
  loadLiveTenant,
  loadUsage,
  listTenants,
  pickAudit,
  tempExpiry,
} from './tenants-service';

interface Opts {
  env: Env;
  uploadDir: string;
}

function constraintOf(err: unknown): string {
  let e = err as { constraint?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.constraint === 'string') return e.constraint;
    e = e.cause as typeof e;
  }
  return '';
}

const duplicate = (field: 'slug' | 'owner.email') =>
  new AppError('CONFLICT', 'Record already exists', { reason: 'duplicate', field });

const tenantsRoutes: FastifyPluginAsyncZod<Opts> = async (app, opts) => {
  app.addHook('onRequest', app.requirePlatformAdmin);
  await app.register(fastifyMultipart, {
    limits: { fileSize: opts.env.UPLOAD_MAX_BYTES, files: 1, fields: 0 },
  });

  app.get(
    '/tenants',
    {
      schema: {
        querystring: platformTenantsQuerySchema,
        response: { 200: platformTenantsPageSchema },
      },
    },
    async (request) => {
      const page = await listTenants(app.db, request.query);
      request.platformAudit = { action: 'tenant.list', after: request.query };
      return page;
    },
  );

  app.post(
    '/tenants',
    { schema: { body: createTenantBodySchema, response: { 201: createTenantResponseSchema } } },
    async (request, reply) => {
      const id = request.body.id ?? newId();
      const temporaryPassword = generateTempPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      const tempExpiresAt = tempExpiry();
      try {
        const result = await app.db.transaction(async (tx) => {
          const ids = await provisionTenant(
            tx,
            { ...request.body, id },
            { passwordHash, tempExpiresAt },
          );
          const tenant = await loadDetail(tx, ids.tenantId);
          const owner = tenant.owners[0];
          await writeAudit(tx, request, {
            action: 'tenant.create',
            tenantId: ids.tenantId,
            targetType: 'tenant',
            targetId: ids.tenantId,
            after: {
              ...pickAudit(tenant, [
                'slug',
                'nameAr',
                'nameEn',
                'vatNumber',
                'crNumber',
                'timezone',
                'status',
              ]),
              branchId: ids.branchId,
              owner: { id: ids.ownerId, email: owner?.email, mustChangePassword: true },
            },
          });
          return { tenant, ownerId: ids.ownerId };
        });
        return reply.code(201).send({
          tenant: result.tenant,
          ownerId: result.ownerId,
          temporaryPassword,
          temporaryPasswordExpiresAt: tempExpiresAt.toISOString(),
        });
      } catch (err) {
        const c = constraintOf(err);
        if (c === 'tenants_slug_unique') throw duplicate('slug');
        if (c === 'users_email_uq') throw duplicate('owner.email');
        if (c === 'tenants_pkey')
          throw new AppError('CONFLICT', 'Record already exists', { reason: 'id_exists' });
        throw err;
      }
    },
  );

  app.get(
    '/tenants/:id',
    { schema: { params: idParamsSchema, response: { 200: platformTenantDetailSchema } } },
    async (request) => {
      const detail = await loadDetail(app.db, request.params.id);
      request.platformAudit = {
        action: 'tenant.view',
        tenantId: detail.id,
        targetType: 'tenant',
        targetId: detail.id,
      };
      return detail;
    },
  );

  app.patch(
    '/tenants/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updatePlatformTenantBodySchema,
        response: { 200: platformTenantDetailSchema },
      },
    },
    async (request) => {
      const { version, ...fields } = request.body;
      const id = request.params.id;
      assertOwnUpload(fields.logoUrl, id, 'logoUrl');
      return app.db.transaction(async (tx) => {
        const before = await loadDetail(tx, id);
        if (before.version !== version)
          throw new AppError('VERSION_CONFLICT', 'Version conflict', {
            currentVersion: before.version,
          });
        const changeSeq = await nextChangeSeq(tx, id);
        const set = defined(fields);
        const rows = await tx
          .update(tenants)
          .set({ ...set, version: sql`${tenants.version} + 1`, changeSeq })
          .where(and(eq(tenants.id, id), isNull(tenants.deletedAt), eq(tenants.version, version)))
          .returning({ id: tenants.id });
        if (rows.length === 0) {
          const cur = await loadLiveTenant(tx, id);
          throw new AppError('VERSION_CONFLICT', 'Version conflict', {
            currentVersion: cur.version,
          });
        }
        const after = await loadDetail(tx, id);
        const keys = Object.keys(set);
        await writeAudit(tx, request, {
          action: 'tenant.update',
          tenantId: id,
          targetType: 'tenant',
          targetId: id,
          before: pickAudit(before, keys),
          after: pickAudit(after, keys),
        });
        return after;
      });
    },
  );

  app.post(
    '/tenants/:id/logo',
    { schema: { params: idParamsSchema, response: { 200: platformTenantDetailSchema } } },
    async (request) => {
      const id = request.params.id;
      await loadLiveTenant(app.db, id);
      const { buf, ext } = await readImageUpload(request, opts.env.UPLOAD_MAX_BYTES);
      const url = await storeUpload(opts.uploadDir, id, buf, ext);
      return app.db.transaction(async (tx) => {
        const before = await loadDetail(tx, id);
        const changeSeq = await nextChangeSeq(tx, id);
        await tx
          .update(tenants)
          .set({ logoUrl: url, version: sql`${tenants.version} + 1`, changeSeq })
          .where(eq(tenants.id, id));
        const after = await loadDetail(tx, id);
        await writeAudit(tx, request, {
          action: 'tenant.logo_upload',
          tenantId: id,
          targetType: 'tenant',
          targetId: id,
          before: { logoUrl: before.logoUrl },
          after: { logoUrl: after.logoUrl },
        });
        return after;
      });
    },
  );

  app.post(
    '/tenants/:id/suspend',
    {
      schema: {
        params: idParamsSchema,
        body: suspendTenantBodySchema,
        response: { 200: platformTenantDetailSchema },
      },
    },
    async (request) => {
      const id = request.params.id;
      const { reason } = request.body;
      let changed = false;
      const detail = await app.db.transaction(async (tx) => {
        const [locked] = await tx
          .select({ status: tenants.status })
          .from(tenants)
          .where(and(eq(tenants.id, id), isNull(tenants.deletedAt)))
          .for('update');
        if (!locked) throw new AppError('NOT_FOUND', 'Tenant not found');
        const before = await loadDetail(tx, id);
        if (locked.status !== 'suspended') {
          changed = true;
          await tx
            .update(tenants)
            .set({
              status: 'suspended',
              suspendedAt: new Date(),
              suspendedReason: reason,
              version: sql`${tenants.version} + 1`,
            })
            .where(eq(tenants.id, id));
          await tx
            .update(refreshTokens)
            .set({ revokedAt: new Date() })
            .where(and(eq(refreshTokens.tenantId, id), isNull(refreshTokens.revokedAt)));
        }
        const after = await loadDetail(tx, id);
        await writeAudit(tx, request, {
          action: 'tenant.suspend',
          tenantId: id,
          targetType: 'tenant',
          targetId: id,
          before: pickAudit(before, ['status', 'suspendedReason']),
          after: pickAudit(after, ['status', 'suspendedReason']),
        });
        return after;
      });
      if (changed) {
        invalidateAccessCache(id);
        publishDomainEvent({ type: 'access.blocked', tenantId: id, branchId: null });
      }
      return detail;
    },
  );

  app.post(
    '/tenants/:id/reactivate',
    {
      schema: {
        params: idParamsSchema,
        body: reactivateTenantBodySchema,
        response: { 200: platformTenantDetailSchema },
      },
    },
    async (request) => {
      const id = request.params.id;
      const detail = await app.db.transaction(async (tx) => {
        const [locked] = await tx
          .select({ status: tenants.status })
          .from(tenants)
          .where(and(eq(tenants.id, id), isNull(tenants.deletedAt)))
          .for('update');
        if (!locked) throw new AppError('NOT_FOUND', 'Tenant not found');
        const before = await loadDetail(tx, id);
        if (locked.status !== 'active')
          await tx
            .update(tenants)
            .set({
              status: 'active',
              suspendedAt: null,
              suspendedReason: null,
              version: sql`${tenants.version} + 1`,
            })
            .where(eq(tenants.id, id));
        const after = await loadDetail(tx, id);
        await writeAudit(tx, request, {
          action: 'tenant.reactivate',
          tenantId: id,
          targetType: 'tenant',
          targetId: id,
          before: pickAudit(before, ['status', 'suspendedReason']),
          after: pickAudit(after, ['status', 'suspendedReason']),
        });
        return after;
      });
      invalidateAccessCache(id);
      return detail;
    },
  );

  app.post(
    '/tenants/:id/owners/:userId/reset-password',
    {
      schema: {
        params: ownerPasswordResetParamsSchema,
        body: reactivateTenantBodySchema,
        response: { 200: ownerPasswordResetResponseSchema },
      },
    },
    async (request) => {
      const { id, userId } = request.params;
      const temporaryPassword = generateTempPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      const expires = tempExpiry();
      return app.db.transaction(async (tx) => {
        await loadLiveTenant(tx, id);
        const [owner] = await tx
          .select()
          .from(users)
          .where(
            and(
              eq(users.id, userId),
              eq(users.tenantId, id),
              eq(users.role, 'owner'),
              isNull(users.deletedAt),
            ),
          )
          .for('update');
        if (!owner || !owner.email) throw new AppError('NOT_FOUND', 'Owner not found');
        const changeSeq = await nextChangeSeq(tx, id);
        await tx
          .update(users)
          .set({
            passwordHash,
            mustChangePassword: true,
            tempPasswordExpiresAt: expires,
            passwordChangedAt: new Date(),
            version: sql`${users.version} + 1`,
            changeSeq,
          })
          .where(and(eq(users.id, userId), eq(users.tenantId, id)));
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(refreshTokens.tenantId, id),
              eq(refreshTokens.userId, userId),
              isNull(refreshTokens.revokedAt),
            ),
          );
        await writeAudit(tx, request, {
          action: 'tenant.owner_password_reset',
          tenantId: id,
          targetType: 'user',
          targetId: userId,
          before: { id: userId, email: owner.email, mustChangePassword: owner.mustChangePassword },
          after: { id: userId, email: owner.email, mustChangePassword: true },
        });
        return {
          userId,
          email: owner.email,
          temporaryPassword,
          temporaryPasswordExpiresAt: expires.toISOString(),
        };
      });
    },
  );

  app.get(
    '/tenants/:id/usage',
    { schema: { params: idParamsSchema, response: { 200: tenantUsageSchema } } },
    async (request) => {
      const usage = await loadUsage(app.db, request.params.id);
      request.platformAudit = {
        action: 'tenant.usage_view',
        tenantId: request.params.id,
        targetType: 'tenant',
        targetId: request.params.id,
      };
      return usage;
    },
  );
};

export default tenantsRoutes;
