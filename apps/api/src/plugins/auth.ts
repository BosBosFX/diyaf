import type { DeviceType, Role } from '@diyaf/shared';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import { branches, devices, tenants, users } from '../db/schema';
import { accessBlock, blockOf } from '../lib/access';
import { sha256Hex } from '../lib/tokens';
import { AppError } from './errors';

export type Amr = 'pwd' | 'pin';
export interface UserAuth {
  kind: 'user';
  tenantId: string;
  branchId: string | null;
  userId: string;
  role: Role;
  deviceId: string | null;
  amr: Amr;
  /** M14 (#165): token minted with a console-issued temporary password. */
  pwc?: boolean;
}
export interface DeviceAuth {
  kind: 'device';
  tenantId: string;
  branchId: string;
  deviceId: string;
  deviceType: DeviceType;
}
export type AuthContext = UserAuth | DeviceAuth;

export interface JwtClaims {
  sub: string;
  tid: string;
  bid: string | null;
  role: Role;
  did: string | null;
  amr: Amr;
  pwc?: boolean;
  aud?: string;
  iat?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
  interface FastifyInstance {
    /** Requires a verified user JWT (any amr). */
    requireUser: (request: FastifyRequest) => Promise<void>;
    /** Like requireUser but lets a `pwc` token through (GET /auth/me). */
    requireUserAllowPwc: (request: FastifyRequest) => Promise<void>;
    /** User JWT, amr=pwd, `pwc` allowed (POST /auth/change-password). */
    requirePwdAllowPwc: (request: FastifyRequest) => Promise<void>;
    /** Back-office guard: user JWT, amr=pwd, one of the roles. */
    requireRole: (...roles: Role[]) => (request: FastifyRequest) => Promise<void>;
    /** Requires a non-revoked device token. */
    requireDevice: (request: FastifyRequest) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtClaims;
    user: JwtClaims;
  }
}

/** Typed accessors for handlers, after a guard has run. */
export function userAuth(request: FastifyRequest): UserAuth {
  if (request.auth?.kind !== 'user')
    throw new AppError('UNAUTHENTICATED', 'Authentication required');
  return request.auth;
}
export function deviceAuth(request: FastifyRequest): DeviceAuth {
  if (request.auth?.kind !== 'device')
    throw new AppError('UNAUTHENTICATED', 'Device authentication required');
  return request.auth;
}

const blockedError = (code: 'TENANT_SUSPENDED' | 'BRANCH_INACTIVE') =>
  new AppError(code, code === 'TENANT_SUSPENDED' ? 'Tenant is suspended' : 'Branch is deactivated');

export interface AuthPluginOpts {
  jwtSecret: string;
}

export default fp(async function authPlugin(app: FastifyInstance, opts: AuthPluginOpts) {
  await app.register(fastifyJwt, {
    secret: opts.jwtSecret,
    sign: { algorithm: 'HS256' },
    verify: { algorithms: ['HS256'] },
  });
  app.decorateRequest('auth', null);

  function bearer(request: FastifyRequest): string {
    const h = request.headers.authorization;
    if (!h || !h.toLowerCase().startsWith('bearer '))
      throw new AppError('UNAUTHENTICATED', 'Missing bearer token');
    const token = h.slice(7).trim();
    if (!token) throw new AppError('UNAUTHENTICATED', 'Missing bearer token');
    return token;
  }

  async function authenticateDevice(request: FastifyRequest, token: string): Promise<DeviceAuth> {
    const [found] = await app.db
      .select({
        dev: devices,
        tenantStatus: tenants.status,
        tenantDeletedAt: tenants.deletedAt,
        branchActive: branches.isActive,
      })
      .from(devices)
      .innerJoin(tenants, eq(tenants.id, devices.tenantId))
      .innerJoin(branches, eq(branches.id, devices.branchId))
      .where(eq(devices.tokenHash, sha256Hex(token)))
      .limit(1);
    const dev = found?.dev;
    if (!found || !dev || dev.deletedAt || found.tenantDeletedAt)
      throw new AppError('UNAUTHENTICATED', 'Invalid device token');
    if (dev.revokedAt) throw new AppError('DEVICE_REVOKED', 'Device has been revoked');
    // Throttle last_seen_at to once per minute (also when blocked: usage shows the device tried).
    await app.db
      .update(devices)
      .set({ lastSeenAt: new Date() })
      .where(
        and(
          eq(devices.id, dev.id),
          or(isNull(devices.lastSeenAt), lt(devices.lastSeenAt, sql`now() - interval '1 minute'`)),
        ),
      );
    const blocked = blockOf(found.tenantStatus, !found.branchActive);
    if (blocked)
      throw new AppError(
        blocked,
        blocked === 'TENANT_SUSPENDED' ? 'Tenant is suspended' : 'Branch is deactivated',
      );
    const auth: DeviceAuth = {
      kind: 'device',
      tenantId: dev.tenantId,
      branchId: dev.branchId,
      deviceId: dev.id,
      deviceType: dev.type as DeviceType,
    };
    request.auth = auth;
    return auth;
  }

  async function authenticateUser(request: FastifyRequest, token: string): Promise<UserAuth> {
    let claims: JwtClaims;
    try {
      claims = app.jwt.verify<JwtClaims>(token);
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (code.includes('EXPIRED')) throw new AppError('TOKEN_EXPIRED', 'Access token expired');
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    }
    // Belt and braces: a platform token (aud claim, no tid) is never a tenant session.
    if (
      claims.aud !== undefined ||
      !claims.sub ||
      !claims.tid ||
      !claims.role ||
      (claims.amr !== 'pwd' && claims.amr !== 'pin')
    ) {
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    }
    const auth: UserAuth = {
      kind: 'user',
      tenantId: claims.tid,
      branchId: claims.bid ?? null,
      userId: claims.sub,
      role: claims.role,
      deviceId: claims.did ?? null,
      amr: claims.amr,
      pwc: claims.pwc === true,
    };
    if (auth.amr === 'pin') {
      // A PIN session lives on a device; it dies with the device (or tenant suspension).
      const [row] = await app.db
        .select({
          revokedAt: devices.revokedAt,
          tenantStatus: tenants.status,
          branchActive: branches.isActive,
        })
        .from(devices)
        .innerJoin(tenants, eq(tenants.id, devices.tenantId))
        .innerJoin(branches, eq(branches.id, devices.branchId))
        .where(and(eq(devices.id, auth.deviceId ?? ''), eq(devices.tenantId, auth.tenantId)))
        .limit(1);
      if (!row) throw new AppError('UNAUTHENTICATED', 'Invalid access token');
      if (row.revokedAt) throw new AppError('DEVICE_REVOKED', 'Device has been revoked');
      const blocked =
        blockOf(row.tenantStatus, !row.branchActive) ??
        (await accessBlock(app.db, auth.tenantId, auth.branchId));
      if (blocked) throw blockedError(blocked);
    } else {
      const blocked = await accessBlock(app.db, auth.tenantId, auth.branchId);
      if (blocked) throw blockedError(blocked);
      // #170: tokens issued before the last password write (change, console reset, Staff edit)
      // are dead. iat is in seconds; the column is floored the same way.
      const [u] = await app.db
        .select({ changedAt: users.passwordChangedAt })
        .from(users)
        .where(
          and(
            eq(users.id, auth.userId),
            eq(users.tenantId, auth.tenantId),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);
      if (
        !u ||
        typeof claims.iat !== 'number' ||
        claims.iat < Math.floor(u.changedAt.getTime() / 1000)
      )
        throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    }
    request.auth = auth;
    return auth;
  }

  const pwcCheck = (auth: UserAuth) => {
    if (auth.pwc)
      throw new AppError('FORBIDDEN', 'Password change required', {
        reason: 'password_change_required',
      });
  };

  app.decorate('requireUser', async (request: FastifyRequest) => {
    const token = bearer(request);
    if (token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A user session is required');
    pwcCheck(await authenticateUser(request, token));
  });

  app.decorate('requireUserAllowPwc', async (request: FastifyRequest) => {
    const token = bearer(request);
    if (token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A user session is required');
    await authenticateUser(request, token);
  });

  app.decorate('requirePwdAllowPwc', async (request: FastifyRequest) => {
    const token = bearer(request);
    if (token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A user session is required');
    const auth = await authenticateUser(request, token);
    if (auth.amr !== 'pwd') throw new AppError('FORBIDDEN', 'Password sign-in required');
  });

  app.decorate('requireRole', (...roles: Role[]) => async (request: FastifyRequest) => {
    const token = bearer(request);
    if (token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A user session is required');
    const auth = await authenticateUser(request, token);
    pwcCheck(auth);
    if (auth.amr !== 'pwd') throw new AppError('FORBIDDEN', 'Password sign-in required');
    if (!roles.includes(auth.role)) throw new AppError('FORBIDDEN', 'Insufficient role');
  });

  app.decorate('requireDevice', async (request: FastifyRequest) => {
    const token = bearer(request);
    if (!token.startsWith('dvt_')) {
      // A valid tenant session on a device route is a role problem (403); anything else (a
      // platform token, garbage) is not authenticated (401).
      try {
        const c = app.jwt.verify<JwtClaims>(token);
        if (c.aud === undefined && c.tid)
          throw new AppError('FORBIDDEN', 'A device token is required');
      } catch (err) {
        if (err instanceof AppError) throw err;
      }
      throw new AppError('UNAUTHENTICATED', 'Invalid device token');
    }
    await authenticateDevice(request, token);
  });
});
