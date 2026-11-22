import {
  PLATFORM_REFRESH_COOKIE,
  platformAdminMeSchema,
  platformChangePasswordBodySchema,
  platformLoginBodySchema,
  platformTokenResponseSchema,
  type PlatformTokenResponse,
} from '@diyaf/shared';
import { eq, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { platformAdmins, platformRefreshTokens } from '../../db/schema';
import { durationToSeconds, type Env } from '../../env';
import { hashPassword, verifyDummy, verifyHash } from '../../lib/passwords';
import { writeAudit } from '../../lib/platform-audit';
import { sha256Hex } from '../../lib/tokens';
import { AppError } from '../../plugins/errors';
import {
  LOCK_MS,
  LOCK_THRESHOLD,
  createPlatformRefresh,
  isLocked,
  revokeAdminFamilies,
  revokePlatformFamily,
  rotatePlatformRefresh,
} from './session';

const COOKIE_PATH = '/api/v1/platform/auth';

interface Opts {
  env: Env;
  rateLimit?: { platformLogin?: number };
}

const platformAuthRoutes: FastifyPluginAsyncZod<Opts> = async (app, opts) => {
  const { env } = opts;
  const ua = (req: FastifyRequest) => req.headers['user-agent'];

  const setCookie = (reply: FastifyReply, token: string, sessionExpiresAt: Date) =>
    reply.setCookie(PLATFORM_REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
      path: COOKIE_PATH,
      maxAge: Math.max(1, Math.floor((sessionExpiresAt.getTime() - Date.now()) / 1000)),
    });
  const clearCookie = (reply: FastifyReply) =>
    reply.clearCookie(PLATFORM_REFRESH_COOKIE, {
      path: COOKIE_PATH,
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
    });

  const meOf = (a: { id: string; email: string; name: string }) => ({
    id: a.id,
    email: a.email,
    name: a.name,
    deployEnv: env.DEPLOY_ENV,
  });
  const tokenResponse = (a: {
    id: string;
    email: string;
    name: string;
  }): PlatformTokenResponse => ({
    accessToken: app.platformJwt.sign({ sub: a.id }, { expiresIn: env.PLATFORM_ACCESS_TOKEN_TTL }),
    expiresIn: durationToSeconds(env.PLATFORM_ACCESS_TOKEN_TTL),
    admin: meOf(a),
  });

  app.post(
    '/auth/login',
    {
      config: {
        rateLimit: {
          max: opts.rateLimit?.platformLogin ?? env.PLATFORM_LOGIN_RATE_LIMIT,
          timeWindow: '1 minute',
        },
      },
      schema: { body: platformLoginBodySchema, response: { 200: platformTokenResponseSchema } },
    },
    async (request, reply) => {
      const email = request.body.email;
      const [admin] = await app.db
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.email, email))
        .limit(1);
      const locked = !!admin && isLocked(admin);
      const ok = admin
        ? await verifyHash(request.body.password, admin.passwordHash)
        : (await verifyDummy(request.body.password), false);
      if (!admin || !ok || !admin.isActive || locked) {
        if (admin && !ok && !locked) {
          // 5 consecutive failures lock the account for 15 minutes; the counter restarts after.
          const lockUntil = new Date(Date.now() + LOCK_MS);
          await app.db
            .update(platformAdmins)
            .set({
              failedLoginCount: sql`case when ${platformAdmins.failedLoginCount} + 1 >= ${LOCK_THRESHOLD} then 0 else ${platformAdmins.failedLoginCount} + 1 end`,
              lockedUntil: sql`case when ${platformAdmins.failedLoginCount} + 1 >= ${LOCK_THRESHOLD} then ${lockUntil.toISOString()}::timestamptz else ${platformAdmins.lockedUntil} end`,
              // a lockout also ends the sessions issued before it
              passwordChangedAt: sql`case when ${platformAdmins.failedLoginCount} + 1 >= ${LOCK_THRESHOLD} then now() else ${platformAdmins.passwordChangedAt} end`,
            })
            .where(eq(platformAdmins.id, admin.id));
        }
        await writeAudit(app.db, request, {
          action: 'admin.login_failed',
          targetType: admin ? 'platform_admin' : null,
          targetId: admin?.id ?? null,
          actor: { adminId: admin?.id ?? null, email },
        });
        throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password');
      }
      const session = await app.db.transaction(async (tx) => {
        await tx
          .update(platformAdmins)
          .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
          .where(eq(platformAdmins.id, admin.id));
        const s = await createPlatformRefresh(tx, admin.id, ua(request));
        await writeAudit(tx, request, {
          action: 'admin.login',
          targetType: 'platform_admin',
          targetId: admin.id,
          actor: { adminId: admin.id, email: admin.email },
        });
        return s;
      });
      setCookie(reply, session.token, session.sessionExpiresAt);
      return tokenResponse(admin);
    },
  );

  app.post(
    '/auth/refresh',
    { schema: { response: { 200: platformTokenResponseSchema } } },
    async (request, reply) => {
      const presented = request.cookies[PLATFORM_REFRESH_COOKIE];
      if (!presented) throw new AppError('UNAUTHENTICATED', 'Missing refresh token');
      try {
        const r = await rotatePlatformRefresh(app.db, presented, ua(request));
        setCookie(reply, r.token, r.sessionExpiresAt);
        return tokenResponse(r.admin);
      } catch (err) {
        clearCookie(reply);
        throw err;
      }
    },
  );

  app.post('/auth/logout', { schema: { response: { 204: z.null() } } }, async (request, reply) => {
    const presented = request.cookies[PLATFORM_REFRESH_COOKIE];
    if (presented) {
      const [row] = await app.db
        .select({
          familyId: platformRefreshTokens.familyId,
          adminId: platformRefreshTokens.adminId,
          email: platformAdmins.email,
        })
        .from(platformRefreshTokens)
        .innerJoin(platformAdmins, eq(platformAdmins.id, platformRefreshTokens.adminId))
        .where(eq(platformRefreshTokens.tokenHash, sha256Hex(presented)))
        .limit(1);
      if (row) {
        await revokePlatformFamily(app.db, row.familyId);
        await writeAudit(app.db, request, {
          action: 'admin.logout',
          targetType: 'platform_admin',
          targetId: row.adminId,
          actor: { adminId: row.adminId, email: row.email },
        });
      }
    }
    clearCookie(reply);
    return reply.code(204).send(null);
  });

  app.get(
    '/auth/me',
    { onRequest: app.requirePlatformAdmin, schema: { response: { 200: platformAdminMeSchema } } },
    async (request) => {
      const p = request.platform as NonNullable<typeof request.platform>;
      return meOf({ id: p.adminId, email: p.email, name: p.name });
    },
  );

  app.post(
    '/auth/change-password',
    {
      onRequest: app.requirePlatformAdmin,
      schema: { body: platformChangePasswordBodySchema, response: { 204: z.null() } },
    },
    async (request, reply) => {
      const p = request.platform as NonNullable<typeof request.platform>;
      const [admin] = await app.db
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.id, p.adminId))
        .limit(1);
      const ok = admin ? await verifyHash(request.body.currentPassword, admin.passwordHash) : false;
      if (!admin || !ok) throw new AppError('INVALID_CREDENTIALS', 'Invalid password');
      const passwordHash = await hashPassword(request.body.newPassword);
      // Keep the caller's own session (its family comes from the path-scoped cookie).
      let currentFamily: string | undefined;
      const presented = request.cookies[PLATFORM_REFRESH_COOKIE];
      if (presented) {
        const [r] = await app.db
          .select({
            familyId: platformRefreshTokens.familyId,
            adminId: platformRefreshTokens.adminId,
          })
          .from(platformRefreshTokens)
          .where(eq(platformRefreshTokens.tokenHash, sha256Hex(presented)))
          .limit(1);
        if (r && r.adminId === admin.id) currentFamily = r.familyId;
      }
      await app.db.transaction(async (tx) => {
        await tx
          .update(platformAdmins)
          .set({
            passwordHash,
            passwordChangedAt: new Date(),
            version: sql`${platformAdmins.version} + 1`,
          })
          .where(eq(platformAdmins.id, admin.id));
        await revokeAdminFamilies(tx, admin.id, currentFamily);
        await writeAudit(tx, request, {
          action: 'admin.password_change',
          targetType: 'platform_admin',
          targetId: admin.id,
        });
      });
      return reply.code(204).send(null);
    },
  );
};

export default platformAuthRoutes;
