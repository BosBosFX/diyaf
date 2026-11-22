import { newId } from '@diyaf/shared';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { platformAdmins, platformRefreshTokens } from '../../db/schema';
import { randomToken, sha256Hex } from '../../lib/tokens';
import { AppError } from '../../plugins/errors';

export const IDLE_MS = 2 * 3_600_000;
export const SESSION_MS = 12 * 3_600_000;
export const LOCK_THRESHOLD = 5;
export const LOCK_MS = 15 * 60_000;

type AdminRow = typeof platformAdmins.$inferSelect;

export const isLocked = (a: AdminRow): boolean => !!a.lockedUntil && a.lockedUntil > new Date();

/** Creates a refresh token; the idle expiry never passes the absolute session end. */
export async function createPlatformRefresh(
  db: DbOrTx,
  adminId: string,
  userAgent: string | undefined,
  opts: { familyId?: string; sessionExpiresAt?: Date; id?: string } = {},
): Promise<{ token: string; sessionExpiresAt: Date }> {
  const now = Date.now();
  const sessionExpiresAt = opts.sessionExpiresAt ?? new Date(now + SESSION_MS);
  const token = randomToken();
  await db.insert(platformRefreshTokens).values({
    id: opts.id ?? newId(),
    adminId,
    tokenHash: sha256Hex(token),
    familyId: opts.familyId ?? newId(),
    expiresAt: new Date(Math.min(now + IDLE_MS, sessionExpiresAt.getTime())),
    sessionExpiresAt,
    userAgent: userAgent?.slice(0, 255) ?? null,
  });
  return { token, sessionExpiresAt };
}

export async function revokePlatformFamily(db: DbOrTx, familyId: string): Promise<void> {
  await db
    .update(platformRefreshTokens)
    .set({ revokedAt: sql`now()` })
    .where(
      and(eq(platformRefreshTokens.familyId, familyId), isNull(platformRefreshTokens.revokedAt)),
    );
}

export async function revokeAdminFamilies(
  db: DbOrTx,
  adminId: string,
  exceptFamilyId?: string,
): Promise<void> {
  await db
    .update(platformRefreshTokens)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(platformRefreshTokens.adminId, adminId),
        isNull(platformRefreshTokens.revokedAt),
        exceptFamilyId ? ne(platformRefreshTokens.familyId, exceptFamilyId) : undefined,
      ),
    );
}

/** Rotation with family reuse detection (as the tenant realm, §4). */
export async function rotatePlatformRefresh(
  db: DbOrTx,
  presented: string,
  userAgent: string | undefined,
): Promise<{ admin: AdminRow; token: string; sessionExpiresAt: Date }> {
  const [row] = await db
    .select()
    .from(platformRefreshTokens)
    .where(eq(platformRefreshTokens.tokenHash, sha256Hex(presented)))
    .limit(1);
  if (!row) throw new AppError('UNAUTHENTICATED', 'Invalid refresh token');
  const newTokenId = newId();
  const claimed = await db
    .update(platformRefreshTokens)
    .set({ revokedAt: sql`now()`, replacedBy: newTokenId })
    .where(and(eq(platformRefreshTokens.id, row.id), isNull(platformRefreshTokens.revokedAt)))
    .returning({ id: platformRefreshTokens.id });
  if (claimed.length === 0) {
    await revokePlatformFamily(db, row.familyId);
    throw new AppError('UNAUTHENTICATED', 'Refresh token reuse detected');
  }
  const now = Date.now();
  if (row.expiresAt.getTime() < now || row.sessionExpiresAt.getTime() < now) {
    await revokePlatformFamily(db, row.familyId);
    throw new AppError('UNAUTHENTICATED', 'Refresh token expired');
  }
  const [admin] = await db
    .select()
    .from(platformAdmins)
    .where(eq(platformAdmins.id, row.adminId))
    .limit(1);
  if (!admin || !admin.isActive || isLocked(admin)) {
    await revokePlatformFamily(db, row.familyId);
    throw new AppError('UNAUTHENTICATED', 'Admin is no longer active');
  }
  const { token } = await createPlatformRefresh(db, admin.id, userAgent, {
    familyId: row.familyId,
    sessionExpiresAt: row.sessionExpiresAt,
    id: newTokenId,
  });
  return { admin, token, sessionExpiresAt: row.sessionExpiresAt };
}
