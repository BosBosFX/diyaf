import type { DeviceType, Role } from '@diyaf/shared';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import { devices, tenants } from '../db/schema';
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
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
  interface FastifyInstance {
    /** Requires a verified user JWT (any amr). */
    requireUser: (request: FastifyRequest) => Promise<void>;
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
      .select({ dev: devices, tenantStatus: tenants.status, tenantDeletedAt: tenants.deletedAt })
      .from(devices)
      .innerJoin(tenants, eq(tenants.id, devices.tenantId))
      .where(eq(devices.tokenHash, sha256Hex(token)))
      .limit(1);
    const dev = found?.dev;
    if (!found || !dev || dev.deletedAt)
      throw new AppError('UNAUTHENTICATED', 'Invalid device token');
    if (dev.revokedAt) throw new AppError('DEVICE_REVOKED', 'Device has been revoked');
    if (found.tenantStatus !== 'active' || found.tenantDeletedAt)
      throw new AppError('FORBIDDEN', 'Tenant is suspended');
    // Throttle last_seen_at to once per minute.
    await app.db
      .update(devices)
      .set({ lastSeenAt: new Date() })
      .where(
        and(
          eq(devices.id, dev.id),
          or(isNull(devices.lastSeenAt), lt(devices.lastSeenAt, sql`now() - interval '1 minute'`)),
        ),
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
    if (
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
    };
    if (auth.amr === 'pin') {
      // A PIN session lives on a device; it dies with the device (or tenant suspension).
      const [row] = await app.db
        .select({ revokedAt: devices.revokedAt, tenantStatus: tenants.status })
        .from(devices)
        .innerJoin(tenants, eq(tenants.id, devices.tenantId))
        .where(and(eq(devices.id, auth.deviceId ?? ''), eq(devices.tenantId, auth.tenantId)))
        .limit(1);
      if (!row) throw new AppError('UNAUTHENTICATED', 'Invalid access token');
      if (row.revokedAt) throw new AppError('DEVICE_REVOKED', 'Device has been revoked');
      if (row.tenantStatus !== 'active') throw new AppError('FORBIDDEN', 'Tenant is suspended');
    }
    request.auth = auth;
    return auth;
  }

  app.decorate('requireUser', async (request: FastifyRequest) => {
    const token = bearer(request);
    if (token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A user session is required');
    await authenticateUser(request, token);
  });

  app.decorate('requireRole', (...roles: Role[]) => async (request: FastifyRequest) => {
    const token = bearer(request);
    if (token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A user session is required');
    const auth = await authenticateUser(request, token);
    if (auth.amr !== 'pwd') throw new AppError('FORBIDDEN', 'Password sign-in required');
    if (!roles.includes(auth.role)) throw new AppError('FORBIDDEN', 'Insufficient role');
  });

  app.decorate('requireDevice', async (request: FastifyRequest) => {
    const token = bearer(request);
    if (!token.startsWith('dvt_')) throw new AppError('FORBIDDEN', 'A device token is required');
    await authenticateDevice(request, token);
  });
});
