import type { Me, TokenResponse } from '@diyaf/shared';
import { newId } from '@diyaf/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client';
import { refreshTokens, tenants, users } from '../../db/schema';
import { durationToSeconds, type Env } from '../../env';
import { randomToken, sha256Hex } from '../../lib/tokens';
import { accessBlock } from '../../lib/access';
import type { Amr, JwtClaims } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

type UserRow = typeof users.$inferSelect;
type TenantRow = typeof tenants.$inferSelect;

export function toMe(user: UserRow, tenant: TenantRow, deviceId: string | null, amr: Amr): Me {
  return {
    id: user.id,
    tenantId: user.tenantId,
    branchId: user.branchId,
    role: user.role as Me['role'],
    nameAr: user.nameAr,
    nameEn: user.nameEn,
    email: user.email,
    deviceId,
    amr,
    tenant: { id: tenant.id, nameAr: tenant.nameAr, nameEn: tenant.nameEn },
    mustChangePassword: user.mustChangePassword,
  };
}

export function issueAccessToken(
  app: FastifyInstance,
  env: Env,
  user: UserRow,
  tenant: TenantRow,
  opts: { amr: Amr; deviceId: string | null },
): TokenResponse {
  const ttl = opts.amr === 'pin' ? env.PIN_TOKEN_TTL : env.ACCESS_TOKEN_TTL;
  const claims: JwtClaims = {
    sub: user.id,
    tid: user.tenantId,
    bid: user.branchId,
    role: user.role as JwtClaims['role'],
    did: opts.deviceId,
    amr: opts.amr,
    // #165: a console-issued temporary password limits the session to change-password.
    ...(opts.amr === 'pwd' && user.mustChangePassword ? { pwc: true } : {}),
  };
  const accessToken = app.jwt.sign(claims, { expiresIn: ttl });
  return {
    accessToken,
    expiresIn: durationToSeconds(ttl),
    user: toMe(user, tenant, opts.deviceId, opts.amr),
  };
}

export async function loadTenant(db: Db, tenantId: string): Promise<TenantRow> {
  const [t] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!t || t.deletedAt) throw new AppError('UNAUTHENTICATED', 'Tenant not found');
  return t;
}

/** TENANT_SUSPENDED / BRANCH_INACTIVE for a user's login/refresh (fresh read, #158, #160). */
export async function assertUserAccess(db: Db, user: UserRow): Promise<void> {
  const blocked = await accessBlock(db, user.tenantId, user.branchId, { fresh: true });
  if (blocked)
    throw new AppError(
      blocked,
      blocked === 'TENANT_SUSPENDED' ? 'Tenant is suspended' : 'Branch is deactivated',
    );
}

export async function loadActiveUser(
  db: Db,
  tenantId: string,
  userId: string,
): Promise<UserRow | undefined> {
  const [u] = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.tenantId, tenantId),
        isNull(users.deletedAt),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  return u;
}

/** Creates a refresh token (new family unless given) and returns the opaque value for the cookie. */
export async function createRefreshToken(
  db: Db,
  env: Env,
  user: UserRow,
  userAgent: string | undefined,
  familyId: string = newId(),
): Promise<string> {
  const token = randomToken();
  await db.insert(refreshTokens).values({
    id: newId(),
    tenantId: user.tenantId,
    userId: user.id,
    tokenHash: sha256Hex(token),
    familyId,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    userAgent: userAgent?.slice(0, 255) ?? null,
  });
  return token;
}

export async function revokeFamily(db: Db, familyId: string): Promise<void> {
  await db
    .update(refreshTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
}

/**
 * Rotates a refresh token. Presenting an already-revoked token means theft or a replay: the whole
 * family is revoked. Returns the user and the new opaque token.
 */
export async function rotateRefreshToken(
  db: Db,
  env: Env,
  presented: string,
  userAgent: string | undefined,
  /** Runs after the user is loaded; a throw revokes the family (access blocked, #158). */
  guard?: (user: UserRow) => Promise<void>,
): Promise<{ user: UserRow; token: string }> {
  const [row] = await db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, sha256Hex(presented)))
    .limit(1);
  if (!row) throw new AppError('UNAUTHENTICATED', 'Invalid refresh token');

  // Atomically claim the token; losing the race (or a prior revoke) counts as reuse.
  const newTokenId = newId();
  const claimed = await db
    .update(refreshTokens)
    .set({ revokedAt: sql`now()`, replacedBy: newTokenId })
    .where(and(eq(refreshTokens.id, row.id), isNull(refreshTokens.revokedAt)))
    .returning({ id: refreshTokens.id });
  if (claimed.length === 0) {
    await revokeFamily(db, row.familyId);
    throw new AppError('UNAUTHENTICATED', 'Refresh token reuse detected');
  }
  if (row.expiresAt.getTime() < Date.now()) {
    await revokeFamily(db, row.familyId);
    throw new AppError('UNAUTHENTICATED', 'Refresh token expired');
  }
  const user = await loadActiveUser(db, row.tenantId, row.userId);
  if (!user) {
    await revokeFamily(db, row.familyId);
    throw new AppError('UNAUTHENTICATED', 'User is no longer active');
  }
  if (guard) {
    try {
      await guard(user);
    } catch (err) {
      await revokeFamily(db, row.familyId);
      throw err;
    }
  }
  const token = randomToken();
  await db.insert(refreshTokens).values({
    id: newTokenId,
    tenantId: row.tenantId,
    userId: row.userId,
    tokenHash: sha256Hex(token),
    familyId: row.familyId,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    userAgent: userAgent?.slice(0, 255) ?? null,
  });
  return { user, token };
}
