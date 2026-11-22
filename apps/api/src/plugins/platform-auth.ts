import { eq } from 'drizzle-orm';
import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { platformAdmins } from '../db/schema';
import { AppError } from './errors';

/** Platform realm auth (ARCHITECTURE §20.1, #155): separate secret + audience, own guard. */
export const PLATFORM_AUDIENCE = 'diyaf:platform';

export interface PlatformContext {
  adminId: string;
  email: string;
  name: string;
}

export interface PlatformClaims {
  sub: string;
  aud?: string;
  iat?: number;
  exp?: number;
}

interface PlatformJwt {
  sign: (payload: object, opts?: { expiresIn?: string | number }) => string;
  verify: <T>(token: string) => T;
}

/** Audit data a read route stores for the onResponse hook (written only for 2xx). */
export interface PlatformAuditDraft {
  action: string;
  tenantId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  after?: unknown;
}

declare module 'fastify' {
  interface FastifyRequest {
    platform: PlatformContext | null;
    platformAudit: PlatformAuditDraft | null;
  }
  interface FastifyInstance {
    requirePlatformAdmin: (request: FastifyRequest) => Promise<void>;
    platformJwt: PlatformJwt;
  }
}

export interface PlatformAuthOpts {
  secret: string;
  accessTtl: string;
}

export default fp(async function platformAuthPlugin(app: FastifyInstance, opts: PlatformAuthOpts) {
  await app.register(fastifyJwt, {
    secret: opts.secret,
    namespace: 'platform',
    sign: { algorithm: 'HS256', aud: PLATFORM_AUDIENCE } as never,
    verify: { algorithms: ['HS256'], allowedAud: PLATFORM_AUDIENCE } as never,
  });
  const jwt = (app.jwt as unknown as { platform: PlatformJwt }).platform;
  app.decorate('platformJwt', {
    sign: (payload, o) => jwt.sign(payload, o),
    verify: <T>(token: string) => jwt.verify<T>(token),
  } satisfies PlatformJwt);
  app.decorateRequest('platform', null);
  app.decorateRequest('platformAudit', null);

  app.decorate('requirePlatformAdmin', async (request: FastifyRequest) => {
    const h = request.headers.authorization;
    if (!h || !h.toLowerCase().startsWith('bearer '))
      throw new AppError('UNAUTHENTICATED', 'Missing bearer token');
    const token = h.slice(7).trim();
    if (!token || token.startsWith('dvt_'))
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    let claims: PlatformClaims;
    try {
      claims = app.platformJwt.verify<PlatformClaims>(token);
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (code.includes('EXPIRED')) throw new AppError('TOKEN_EXPIRED', 'Access token expired');
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    }
    if (!claims.sub || claims.aud !== PLATFORM_AUDIENCE)
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    const [admin] = await app.db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.id, claims.sub))
      .limit(1);
    if (!admin || !admin.isActive) throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    // Tokens issued before a password change, lockout or CLI reset are dead (iat is in seconds).
    if (
      typeof claims.iat !== 'number' ||
      claims.iat < Math.floor(admin.passwordChangedAt.getTime() / 1000)
    )
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    request.platform = { adminId: admin.id, email: admin.email, name: admin.name };
  });
});
