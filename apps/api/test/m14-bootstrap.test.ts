import { count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client';
import { platformAdmins, platformAuditLog, platformRefreshTokens } from '../src/db/schema';
import { parseEnv } from '../src/env';
import { verifyHash } from '../src/lib/passwords';
import { bootstrapPlatformAdmin } from '../src/scripts/platform-bootstrap';
import { platformLogin } from './m14-helpers';
import { createTestApp, type TestCtx } from './helpers';

/** M14.1 §20.1: bootstrap from env: created / exists / password_reset / skipped. */
let ctx: TestCtx;
let db: Db;
beforeAll(async () => {
  ctx = await createTestApp();
  db = ctx.db;
});
afterAll(async () => ctx.close());

const envWith = (extra: Record<string, string>) => parseEnv({ ...process.env, ...extra });
const email = () =>
  `boot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@platform.test`;

describe('bootstrapPlatformAdmin', () => {
  it('skipped without both variables or with a short password', async () => {
    expect(await bootstrapPlatformAdmin(db, envWith({}))).toBe('skipped');
    expect(await bootstrapPlatformAdmin(db, envWith({ PLATFORM_ADMIN_EMAIL: email() }))).toBe(
      'skipped',
    );
    expect(
      await bootstrapPlatformAdmin(
        db,
        envWith({ PLATFORM_ADMIN_EMAIL: email(), PLATFORM_ADMIN_PASSWORD: 'short' }),
      ),
    ).toBe('skipped');
  });

  it('production refuses a SEED_* default password', async () => {
    const e = envWith({
      PLATFORM_ADMIN_EMAIL: email(),
      PLATFORM_ADMIN_PASSWORD: 'Diyaf@2026-long',
    });
    const prod = { ...e, NODE_ENV: 'production' as const, SEED_OWNER_PASSWORD: 'Diyaf@2026-long' };
    expect(await bootstrapPlatformAdmin(db, prod)).toBe('skipped');
  });

  it('created, then exists (password untouched), then reset only with PLATFORM_ADMIN_RESET_PASSWORD=yes', async () => {
    const em = email();
    const env = envWith({
      PLATFORM_ADMIN_EMAIL: em.toUpperCase(),
      PLATFORM_ADMIN_PASSWORD: 'First-Password-1',
    });
    expect(await bootstrapPlatformAdmin(db, env)).toBe('created');
    const [row] = await db.select().from(platformAdmins).where(eq(platformAdmins.email, em));
    expect(row).toBeTruthy();
    expect(await verifyHash('First-Password-1', row?.passwordHash ?? '')).toBe(true);
    const audit = await db
      .select()
      .from(platformAuditLog)
      .where(eq(platformAuditLog.targetId, row?.id ?? ''));
    expect(audit.map((a) => [a.action, a.actorEmail, a.actorAdminId])).toEqual([
      ['admin.bootstrap', 'cli', null],
    ]);

    const other = envWith({
      PLATFORM_ADMIN_EMAIL: em,
      PLATFORM_ADMIN_PASSWORD: 'Second-Password-2',
    });
    expect(await bootstrapPlatformAdmin(db, other)).toBe('exists');
    expect((await platformLogin(ctx.app, em, 'First-Password-1')).statusCode).toBe(200);

    // lock the account and open a session, then reset
    await db
      .update(platformAdmins)
      .set({ failedLoginCount: 3, lockedUntil: new Date(Date.now() + 600_000) })
      .where(eq(platformAdmins.email, em));
    const reset = envWith({
      PLATFORM_ADMIN_EMAIL: em,
      PLATFORM_ADMIN_PASSWORD: 'Second-Password-2',
      PLATFORM_ADMIN_RESET_PASSWORD: 'yes',
    });
    expect(await bootstrapPlatformAdmin(db, reset)).toBe('password_reset');
    const [after] = await db.select().from(platformAdmins).where(eq(platformAdmins.email, em));
    expect(after).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    expect((await platformLogin(ctx.app, em, 'First-Password-1')).statusCode).toBe(401);
    expect((await platformLogin(ctx.app, em, 'Second-Password-2')).statusCode).toBe(200);
    const live = await db
      .select({ n: count() })
      .from(platformRefreshTokens)
      .where(eq(platformRefreshTokens.adminId, row?.id ?? ''));
    expect(live[0]?.n).toBeGreaterThan(0);
    const reset2 = await db
      .select()
      .from(platformAuditLog)
      .where(eq(platformAuditLog.action, 'admin.cli_password_reset'));
    expect(reset2.some((a) => a.targetId === row?.id && a.actorEmail === 'cli')).toBe(true);
  });
});
