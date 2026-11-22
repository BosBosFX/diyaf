import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { platformAdmins } from '../db/schema';
import { DEFAULT_SEED_MANAGER_PASSWORD, DEFAULT_SEED_OWNER_PASSWORD, type Env } from '../env';
import { writeAudit } from '../lib/platform-audit';
import { hashPassword } from '../lib/passwords';
import { revokeAdminFamilies } from '../routes/platform/session';

export type BootstrapOutcome = 'created' | 'exists' | 'password_reset' | 'skipped';

/**
 * Creates the first platform admin from env (ARCHITECTURE §20.1; never an endpoint). Needs
 * PLATFORM_ADMIN_EMAIL + PLATFORM_ADMIN_PASSWORD (>= 12 chars; in production also not equal to a
 * SEED_* password or default), else 'skipped'. Existing email: nothing, unless
 * PLATFORM_ADMIN_RESET_PASSWORD=yes (new hash, unlock, counter 0, refresh tokens revoked).
 * Never prints or logs the password.
 */
export async function bootstrapPlatformAdmin(
  db: Db,
  env: Pick<
    Env,
    | 'NODE_ENV'
    | 'PLATFORM_ADMIN_EMAIL'
    | 'PLATFORM_ADMIN_PASSWORD'
    | 'PLATFORM_ADMIN_RESET_PASSWORD'
    | 'SEED_OWNER_PASSWORD'
    | 'SEED_MANAGER_PASSWORD'
  >,
): Promise<BootstrapOutcome> {
  const email = env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.PLATFORM_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12 || password.length > 72) return 'skipped';
  if (
    env.NODE_ENV === 'production' &&
    [
      env.SEED_OWNER_PASSWORD,
      env.SEED_MANAGER_PASSWORD,
      DEFAULT_SEED_OWNER_PASSWORD,
      DEFAULT_SEED_MANAGER_PASSWORD,
    ].includes(password)
  )
    return 'skipped';

  const [existing] = await db
    .select()
    .from(platformAdmins)
    .where(eq(platformAdmins.email, email))
    .limit(1);
  if (existing) {
    if (env.PLATFORM_ADMIN_RESET_PASSWORD !== 'yes') return 'exists';
    const passwordHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      await tx
        .update(platformAdmins)
        .set({
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginCount: 0,
          lockedUntil: null,
          isActive: true,
        })
        .where(eq(platformAdmins.id, existing.id));
      await revokeAdminFamilies(tx, existing.id);
      await writeAudit(tx, null, {
        action: 'admin.cli_password_reset',
        targetType: 'platform_admin',
        targetId: existing.id,
        actor: { adminId: null, email: 'cli' },
      });
    });
    return 'password_reset';
  }
  const passwordHash = await hashPassword(password);
  const id = newId();
  await db.transaction(async (tx) => {
    await tx.insert(platformAdmins).values({ id, email, name: 'Platform Admin', passwordHash });
    await writeAudit(tx, null, {
      action: 'admin.bootstrap',
      targetType: 'platform_admin',
      targetId: id,
      actor: { adminId: null, email: 'cli' },
    });
  });
  return 'created';
}
