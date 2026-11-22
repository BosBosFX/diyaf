import {
  changePasswordBodySchema,
  loginBodySchema,
  meSchema,
  pinLoginBodySchema,
  tokenResponseSchema,
} from '@diyaf/shared';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { users } from '../../db/schema';
import type { Env } from '../../env';
import { hashPassword, verifyDummy, verifyHash } from '../../lib/passwords';
import { sha256Hex } from '../../lib/tokens';
import { deviceAuth, userAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { refreshTokens } from '../../db/schema';
import {
  assertUserAccess,
  createRefreshToken,
  issueAccessToken,
  loadActiveUser,
  loadTenant,
  revokeFamily,
  rotateRefreshToken,
  toMe,
} from './service';

export const REFRESH_COOKIE = 'diyaf_rt';
const COOKIE_PATH = '/api/v1/auth';

interface Opts {
  env: Env;
  rateLimit?: { login?: number; pin?: number };
}

const authRoutes: FastifyPluginAsyncZod<Opts> = async (app, opts) => {
  const { env } = opts;
  const prefix = '/auth';

  const setRefreshCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
      path: COOKIE_PATH,
      maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400,
    });
  const clearRefreshCookie = (reply: FastifyReply) =>
    reply.clearCookie(REFRESH_COOKIE, {
      path: COOKIE_PATH,
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'strict',
    });
  const ua = (req: FastifyRequest) => req.headers['user-agent'];

  app.post(
    `${prefix}/login`,
    {
      config: { rateLimit: { max: opts.rateLimit?.login ?? 10, timeWindow: '1 minute' } },
      schema: { body: loginBodySchema, response: { 200: tokenResponseSchema } },
    },
    async (request, reply) => {
      const email = request.body.email.trim().toLowerCase();
      const [user] = await app.db
        .select()
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)))
        .limit(1);
      const ok = user?.passwordHash
        ? await verifyHash(request.body.password, user.passwordHash)
        : (await verifyDummy(request.body.password), false);
      if (!user || !ok || !user.isActive)
        throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password');
      // #165: a console-issued temporary password past its expiry (only after it matched).
      if (
        user.mustChangePassword &&
        user.tempPasswordExpiresAt &&
        user.tempPasswordExpiresAt < new Date()
      )
        throw new AppError('INVALID_CREDENTIALS', 'Temporary password expired', {
          reason: 'temp_password_expired',
        });
      const tenant = await loadTenant(app.db, user.tenantId);
      await assertUserAccess(app.db, user);
      await app.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      const refresh = await createRefreshToken(app.db, env, user, ua(request));
      setRefreshCookie(reply, refresh);
      return issueAccessToken(app, env, user, tenant, { amr: 'pwd', deviceId: null });
    },
  );

  app.post(
    `${prefix}/refresh`,
    { schema: { response: { 200: tokenResponseSchema } } },
    async (request, reply) => {
      const presented = request.cookies[REFRESH_COOKIE];
      if (!presented) throw new AppError('UNAUTHENTICATED', 'Missing refresh token');
      try {
        const { user, token } = await rotateRefreshToken(app.db, env, presented, ua(request), (u) =>
          assertUserAccess(app.db, u),
        );
        const tenant = await loadTenant(app.db, user.tenantId);
        setRefreshCookie(reply, token);
        return issueAccessToken(app, env, user, tenant, { amr: 'pwd', deviceId: null });
      } catch (err) {
        clearRefreshCookie(reply);
        throw err;
      }
    },
  );

  app.post(
    `${prefix}/logout`,
    { schema: { response: { 204: z.null() } } },
    async (request, reply) => {
      const presented = request.cookies[REFRESH_COOKIE];
      if (presented) {
        const [row] = await app.db
          .select({ familyId: refreshTokens.familyId })
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, sha256Hex(presented)))
          .limit(1);
        if (row) await revokeFamily(app.db, row.familyId);
      }
      clearRefreshCookie(reply);
      return reply.code(204).send(null);
    },
  );

  app.get(
    `${prefix}/me`,
    { preHandler: app.requireUserAllowPwc, schema: { response: { 200: meSchema } } },
    async (request) => {
      const auth = userAuth(request);
      const user = await loadActiveUser(app.db, auth.tenantId, auth.userId);
      if (!user) throw new AppError('UNAUTHENTICATED', 'User is no longer active');
      const tenant = await loadTenant(app.db, auth.tenantId);
      return toMe(user, tenant, auth.deviceId, auth.amr);
    },
  );

  app.post(
    `${prefix}/change-password`,
    {
      preHandler: app.requirePwdAllowPwc,
      schema: { body: changePasswordBodySchema, response: { 200: tokenResponseSchema } },
    },
    async (request, reply) => {
      const auth = userAuth(request);
      const user = await loadActiveUser(app.db, auth.tenantId, auth.userId);
      if (!user) throw new AppError('UNAUTHENTICATED', 'User is no longer active');
      const ok = user.passwordHash
        ? await verifyHash(request.body.currentPassword, user.passwordHash)
        : (await verifyDummy(request.body.currentPassword), false);
      if (!ok) throw new AppError('INVALID_CREDENTIALS', 'Invalid password');
      const passwordHash = await hashPassword(request.body.newPassword);
      const updated = await app.db.transaction(async (tx) => {
        const [row] = await tx
          .update(users)
          .set({
            passwordHash,
            mustChangePassword: false,
            tempPasswordExpiresAt: null,
            passwordChangedAt: new Date(),
            version: sql`${users.version} + 1`,
          })
          .where(and(eq(users.id, user.id), eq(users.tenantId, user.tenantId)))
          .returning();
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.userId, user.id), isNull(refreshTokens.revokedAt)));
        return row as typeof user;
      });
      const tenant = await loadTenant(app.db, user.tenantId);
      const refresh = await createRefreshToken(app.db, env, updated, ua(request));
      setRefreshCookie(reply, refresh);
      return issueAccessToken(app, env, updated, tenant, { amr: 'pwd', deviceId: null });
    },
  );

  app.post(
    `${prefix}/pin-login`,
    {
      preHandler: app.requireDevice,
      config: {
        rateLimit: {
          max: opts.rateLimit?.pin ?? 10,
          timeWindow: '1 minute',
          keyGenerator: (req: FastifyRequest) => {
            // Normalised token (scheme is case-insensitive) so header tricks can't mint new buckets.
            const m = /^bearer\s+(.+)$/i.exec((req.headers.authorization ?? '').trim());
            return `pin:${sha256Hex(m?.[1]?.trim() ?? req.ip)}`;
          },
        },
      },
      schema: { body: pinLoginBodySchema, response: { 200: tokenResponseSchema } },
    },
    async (request) => {
      const dev = deviceAuth(request);
      const [user] = await app.db
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, request.body.userId),
            eq(users.tenantId, dev.tenantId),
            isNull(users.deletedAt),
            eq(users.isActive, true),
            or(isNull(users.branchId), eq(users.branchId, dev.branchId)),
          ),
        )
        .limit(1);
      const ok = user?.pinHash
        ? await verifyHash(request.body.pin, user.pinHash)
        : (await verifyDummy(request.body.pin), false);
      if (!user || !ok) throw new AppError('INVALID_CREDENTIALS', 'Invalid PIN');
      const tenant = await loadTenant(app.db, dev.tenantId);
      await app.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      return issueAccessToken(app, env, user, tenant, { amr: 'pin', deviceId: dev.deviceId });
    },
  );
};

export default authRoutes;
