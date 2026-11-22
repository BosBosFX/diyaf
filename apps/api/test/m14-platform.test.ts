import { TEMP_PASSWORD_PATTERN, newId, type CreateTenantBody } from '@diyaf/shared';
import { and, eq, count } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app';
import { createDb } from '../src/db/client';
import {
  accounts,
  branches,
  kitchenStations,
  platformAdmins,
  platformAuditLog,
  refreshTokens,
  tenants,
  users,
} from '../src/db/schema';
import { parseEnv } from '../src/env';
import { provisionTenant } from '../src/services/provision-tenant';
import { generateTempPassword } from '../src/lib/temp-password';
import { CHART_OF_ACCOUNTS } from '@diyaf/shared';
import {
  bearer,
  claimsFor,
  createTestApp,
  createTestTenant,
  findSecretLeak,
  forgeJwt,
  loginOwner,
  type TestCtx,
} from './helpers';
import { api, errOf, json } from './m1-helpers';
import { registerDevice } from './helpers';
import {
  ADMIN_PASSWORD,
  PLATFORM_COOKIE,
  adminRow,
  adminToken,
  cookieOf,
  createAdmin,
  newTenantBody,
  pcall,
  platformLogin,
} from './m14-helpers';

/** M14.1 §20.1/§20.2: platform realm, tenant console, audit. */
let ctx: TestCtx;
const PLATFORM_SECRET = 'test-only-platform-jwt-secret-0123456789-abcdef';

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});
afterEach(() => {
  vi.useRealTimers();
});

const auditCount = async (action?: string, tenantId?: string) =>
  (
    await ctx.db
      .select({ n: count() })
      .from(platformAuditLog)
      .where(
        and(
          action ? eq(platformAuditLog.action, action) : undefined,
          tenantId ? eq(platformAuditLog.tenantId, tenantId) : undefined,
        ),
      )
  )[0]?.n ?? 0;

describe('realm separation', () => {
  it('tenant JWT, PIN JWT and device token are 401 on /platform; platform JWT is 401 on tenant routes', async () => {
    const t = await createTestTenant(ctx.db, 'sep');
    const { token } = await loginOwner(ctx.app, t);
    const dev = await registerDevice(ctx.app, token);
    const pinJwt = forgeJwt(claimsFor(t, { amr: 'pin', did: dev.body.device.id, role: 'cashier' }));
    for (const tok of [token, pinJwt, dev.body.deviceToken]) {
      const r = await pcall(ctx.app, tok, 'GET', '/tenants');
      expect(r.statusCode).toBe(401);
      expect(errOf(r).code).toBe('UNAUTHENTICATED');
    }
    const { token: ptoken } = await adminToken(ctx.app, ctx.db);
    for (const url of ['/auth/me', '/settings', '/sync/pull']) {
      const r = await ctx.app.inject({
        method: 'GET',
        url: `${api}${url}`,
        headers: bearer(ptoken),
      });
      expect(r.statusCode, url).toBe(401);
    }
    // a token signed with the platform secret but a tenant-shaped payload is not a tenant session
    const forged = forgeJwt(claimsFor(t), { secret: PLATFORM_SECRET });
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(forged) }))
        .statusCode,
    ).toBe(401);
    // a tenant-secret token with the platform audience is refused by the tenant guard
    const withAud = forgeJwt(claimsFor(t, { aud: 'diyaf:platform' }));
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(withAud) }))
        .statusCode,
    ).toBe(401);
    // wrong audience / unsigned on the platform side
    const admin = await createAdmin(ctx.db);
    const now = Math.floor(Date.now() / 1000);
    const noAud = forgeJwt({ sub: admin.id, iat: now, exp: now + 60 }, { secret: PLATFORM_SECRET });
    expect((await pcall(ctx.app, noAud, 'GET', '/auth/me')).statusCode).toBe(401);
    const good = forgeJwt(
      { sub: admin.id, aud: 'diyaf:platform', iat: now, exp: now + 60 },
      { secret: PLATFORM_SECRET },
    );
    expect((await pcall(ctx.app, good, 'GET', '/auth/me')).statusCode).toBe(200);
    const none = forgeJwt({ sub: admin.id, aud: 'diyaf:platform' }, { alg: 'none' });
    expect((await pcall(ctx.app, none, 'GET', '/auth/me')).statusCode).toBe(401);
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/platform/tenants` })).statusCode,
    ).toBe(401);
  });

  it('an inactive admin loses access immediately', async () => {
    const { token, id } = await adminToken(ctx.app, ctx.db);
    expect((await pcall(ctx.app, token, 'GET', '/auth/me')).statusCode).toBe(200);
    await ctx.db.update(platformAdmins).set({ isActive: false }).where(eq(platformAdmins.id, id));
    expect((await pcall(ctx.app, token, 'GET', '/auth/me')).statusCode).toBe(401);
  });

  it('PLATFORM_HOST set: 404 on another host, ok on the right one', async () => {
    const env = parseEnv({ ...process.env, PLATFORM_HOST: 'console.diyaf.test' });
    const { db, pool } = createDb(env.DATABASE_URL);
    const app = await buildApp({
      env,
      db,
      logger: false,
      rateLimit: { login: 1000, pin: 1000, platformLogin: 1000 },
    });
    await app.ready();
    try {
      const a = await createAdmin(db);
      const body = { email: a.email, password: a.password };
      const wrong = await app.inject({
        method: 'POST',
        url: `${api}/platform/auth/login`,
        payload: body,
        headers: { host: 'app.diyaf.test' },
      });
      expect(wrong.statusCode).toBe(404);
      expect(errOf(wrong).code).toBe('NOT_FOUND');
      const ok = await app.inject({
        method: 'POST',
        url: `${api}/platform/auth/login`,
        payload: body,
        headers: { host: 'console.diyaf.test' },
      });
      expect(ok.statusCode).toBe(200);
      const health = await app.inject({
        method: 'GET',
        url: `${api}/health`,
        headers: { host: 'app.diyaf.test' },
      });
      expect(health.statusCode).toBe(200);
    } finally {
      await app.close();
      await pool.end();
    }
  });

  it('GET /health reports deployEnv; /platform/auth/me too', async () => {
    const h = await ctx.app.inject({ method: 'GET', url: `${api}/health` });
    expect(h.json().deployEnv).toBe('development');
    const { token } = await adminToken(ctx.app, ctx.db);
    const me = await pcall(ctx.app, token, 'GET', '/auth/me');
    expect(me.json()).toMatchObject({ deployEnv: 'development', name: 'Admin' });
  });
});

describe('login, refresh, lockout', () => {
  it('login sets a path-scoped HttpOnly strict cookie and audits', async () => {
    const a = await createAdmin(ctx.db);
    const res = await platformLogin(ctx.app, a.email.toUpperCase());
    expect(res.statusCode, res.body).toBe(200);
    const c = res.cookies.find((x) => x.name === PLATFORM_COOKIE) as unknown as Record<
      string,
      unknown
    >;
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/v1/platform/auth' });
    expect(Number(c.maxAge)).toBeGreaterThan(12 * 3600 - 60);
    expect(res.json().admin).toMatchObject({ email: a.email });
    const rows = await ctx.db
      .select()
      .from(platformAuditLog)
      .where(
        and(eq(platformAuditLog.action, 'admin.login'), eq(platformAuditLog.actorAdminId, a.id)),
      );
    expect(rows).toHaveLength(1);
  });

  it('unknown email, wrong password and inactive admin look identical; failures are audited', async () => {
    const a = await createAdmin(ctx.db);
    const inactive = await createAdmin(ctx.db, { isActive: false });
    const r1 = await platformLogin(ctx.app, 'nobody@platform.test');
    const r2 = await platformLogin(ctx.app, a.email, 'wrong-password-123');
    const r3 = await platformLogin(ctx.app, inactive.email);
    for (const r of [r1, r2, r3]) {
      expect(r.statusCode).toBe(401);
      expect(errOf(r)).toMatchObject({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
    }
    const unknown = await ctx.db
      .select()
      .from(platformAuditLog)
      .where(eq(platformAuditLog.actorEmail, 'nobody@platform.test'));
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatchObject({ action: 'admin.login_failed', actorAdminId: null });
  });

  it('5 bad logins lock the account, even the right password fails, then unlocks after 15 min', async () => {
    const a = await createAdmin(ctx.db);
    for (let i = 0; i < 5; i++)
      expect((await platformLogin(ctx.app, a.email, 'nope-nope-nope-1')).statusCode).toBe(401);
    expect((await adminRow(ctx.db, a.id))?.lockedUntil).not.toBeNull();
    expect((await platformLogin(ctx.app, a.email)).statusCode).toBe(401);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * 60_000 });
    expect((await platformLogin(ctx.app, a.email)).statusCode).toBe(200);
    expect((await adminRow(ctx.db, a.id))?.failedLoginCount).toBe(0);
  });

  it('a success resets the failure counter', async () => {
    const a = await createAdmin(ctx.db);
    for (let i = 0; i < 4; i++) await platformLogin(ctx.app, a.email, 'nope-nope-nope-1');
    expect((await platformLogin(ctx.app, a.email)).statusCode).toBe(200);
    expect((await adminRow(ctx.db, a.id))?.failedLoginCount).toBe(0);
    for (let i = 0; i < 4; i++) await platformLogin(ctx.app, a.email, 'nope-nope-nope-1');
    expect((await platformLogin(ctx.app, a.email)).statusCode).toBe(200);
  });

  it('login is rate limited per IP', async () => {
    const env = parseEnv({ ...process.env, PLATFORM_LOGIN_RATE_LIMIT: '2' });
    const { db, pool } = createDb(env.DATABASE_URL);
    const app = await buildApp({ env, db, logger: false });
    await app.ready();
    try {
      const codes: number[] = [];
      for (let i = 0; i < 3; i++)
        codes.push(
          (
            await app.inject({
              method: 'POST',
              url: `${api}/platform/auth/login`,
              payload: { email: 'x@y.test', password: 'abc' },
            })
          ).statusCode,
        );
      expect(codes).toEqual([401, 401, 429]);
    } finally {
      await app.close();
      await pool.end();
    }
  });

  it('refresh rotates, reuse revokes the whole family, logout revokes and audits', async () => {
    const a = await createAdmin(ctx.db);
    const login = await platformLogin(ctx.app, a.email);
    const c1 = cookieOf(login)?.value as string;
    const r1 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/refresh`,
      cookies: { [PLATFORM_COOKIE]: c1 },
    });
    expect(r1.statusCode, r1.body).toBe(200);
    const c2 = cookieOf(r1)?.value as string;
    expect(c2).not.toBe(c1);
    expect(r1.json().accessToken).toBeTruthy();
    // replay of the old token: 401, cookie cleared, family revoked (c2 is dead too)
    const replay = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/refresh`,
      cookies: { [PLATFORM_COOKIE]: c1 },
    });
    expect(replay.statusCode).toBe(401);
    expect(cookieOf(replay)?.value).toBe('');
    const dead = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/refresh`,
      cookies: { [PLATFORM_COOKIE]: c2 },
    });
    expect(dead.statusCode).toBe(401);
    // logout
    const l2 = await platformLogin(ctx.app, a.email);
    const c3 = cookieOf(l2)?.value as string;
    const out = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/logout`,
      cookies: { [PLATFORM_COOKIE]: c3 },
    });
    expect(out.statusCode).toBe(204);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/platform/auth/refresh`,
          cookies: { [PLATFORM_COOKIE]: c3 },
        })
      ).statusCode,
    ).toBe(401);
    const logouts = await ctx.db
      .select()
      .from(platformAuditLog)
      .where(
        and(eq(platformAuditLog.action, 'admin.logout'), eq(platformAuditLog.actorAdminId, a.id)),
      );
    expect(logouts).toHaveLength(1);
    expect(
      (await ctx.app.inject({ method: 'POST', url: `${api}/platform/auth/refresh` })).statusCode,
    ).toBe(401);
  });

  it('idle expiry (2 h) and absolute expiry (12 h)', async () => {
    const a = await createAdmin(ctx.db);
    const login = await platformLogin(ctx.app, a.email);
    const c1 = cookieOf(login)?.value as string;
    const t0 = Date.now();
    // 1h59m idle: still fine; rotation extends idle to 2 h from now
    vi.useFakeTimers({ toFake: ['Date'], now: t0 + 119 * 60_000 });
    const r1 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/refresh`,
      cookies: { [PLATFORM_COOKIE]: c1 },
    });
    expect(r1.statusCode).toBe(200);
    const c2 = cookieOf(r1)?.value as string;
    // another 119 min later is again ok (idle extended), total 3h58m
    vi.setSystemTime(t0 + 238 * 60_000);
    const r2 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/refresh`,
      cookies: { [PLATFORM_COOKIE]: c2 },
    });
    expect(r2.statusCode).toBe(200);
    const c3 = cookieOf(r2)?.value as string;
    // idle timeout: > 2 h of silence
    vi.setSystemTime(t0 + 238 * 60_000 + 121 * 60_000);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/platform/auth/refresh`,
          cookies: { [PLATFORM_COOKIE]: c3 },
        })
      ).statusCode,
    ).toBe(401);
    // absolute: keep refreshing every 100 min until the 12 h mark
    vi.setSystemTime(t0);
    const l = await platformLogin(ctx.app, a.email);
    let cookie = cookieOf(l)?.value as string;
    let at = t0;
    for (let i = 0; i < 6; i++) {
      at += 100 * 60_000;
      vi.setSystemTime(at);
      const r = await ctx.app.inject({
        method: 'POST',
        url: `${api}/platform/auth/refresh`,
        cookies: { [PLATFORM_COOKIE]: cookie },
      });
      expect(r.statusCode, `step ${i}`).toBe(200);
      cookie = cookieOf(r)?.value as string;
    }
    // 600 min elapsed; the next step crosses 12 h (720 min): 700 ok, 800 not
    at += 100 * 60_000;
    vi.setSystemTime(at);
    const r7 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/refresh`,
      cookies: { [PLATFORM_COOKIE]: cookie },
    });
    expect(r7.statusCode).toBe(200);
    cookie = cookieOf(r7)?.value as string;
    at += 100 * 60_000;
    vi.setSystemTime(at);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/platform/auth/refresh`,
          cookies: { [PLATFORM_COOKIE]: cookie },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('an expired platform access token answers TOKEN_EXPIRED', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
    const r = await pcall(ctx.app, token, 'GET', '/auth/me');
    expect(r.statusCode).toBe(401);
    expect(errOf(r).code).toBe('TOKEN_EXPIRED');
  });

  it('change-password: wrong current 401, success revokes other sessions and audits', async () => {
    const a = await createAdmin(ctx.db);
    const l1 = await platformLogin(ctx.app, a.email);
    const l2 = await platformLogin(ctx.app, a.email);
    const token = l1.json().accessToken as string;
    const cookie = cookieOf(l1)?.value as string;
    const bad = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/change-password`,
      headers: bearer(token),
      cookies: { [PLATFORM_COOKIE]: cookie },
      payload: { currentPassword: 'wrong-wrong-12345', newPassword: 'New-Password-456' },
    });
    expect(bad.statusCode).toBe(401);
    expect(errOf(bad).code).toBe('INVALID_CREDENTIALS');
    const ok = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/auth/change-password`,
      headers: bearer(token),
      cookies: { [PLATFORM_COOKIE]: cookie },
      payload: { currentPassword: ADMIN_PASSWORD, newPassword: 'New-Password-456' },
    });
    expect(ok.statusCode, ok.body).toBe(204);
    // other family revoked, own family kept
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/platform/auth/refresh`,
          cookies: { [PLATFORM_COOKIE]: cookieOf(l2)?.value as string },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/platform/auth/refresh`,
          cookies: { [PLATFORM_COOKIE]: cookie },
        })
      ).statusCode,
    ).toBe(200);
    expect((await platformLogin(ctx.app, a.email)).statusCode).toBe(401);
    expect((await platformLogin(ctx.app, a.email, 'New-Password-456')).statusCode).toBe(200);
    expect(await auditCount('admin.password_change')).toBeGreaterThan(0);
  });
});

describe('platform tokens die with credential changes', () => {
  it('change-password, lockout and CLI reset invalidate earlier access tokens', async () => {
    const a = await createAdmin(ctx.db);
    const old = (await platformLogin(ctx.app, a.email)).json().accessToken as string;
    expect((await pcall(ctx.app, old, 'GET', '/auth/me')).statusCode).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5000 });
    await ctx.db
      .update(platformAdmins)
      .set({ passwordChangedAt: new Date() })
      .where(eq(platformAdmins.id, a.id));
    expect((await pcall(ctx.app, old, 'GET', '/auth/me')).statusCode).toBe(401);
    const fresh = (await platformLogin(ctx.app, a.email)).json().accessToken as string;
    expect((await pcall(ctx.app, fresh, 'GET', '/auth/me')).statusCode).toBe(200);
    vi.useRealTimers();
    // lockout
    const b = await createAdmin(ctx.db);
    const tok = (await platformLogin(ctx.app, b.email)).json().accessToken as string;
    await new Promise((r) => setTimeout(r, 1100));
    for (let i = 0; i < 5; i++) await platformLogin(ctx.app, b.email, 'nope-nope-nope-1');
    expect((await pcall(ctx.app, tok, 'GET', '/auth/me')).statusCode).toBe(401);
  });
});

describe('tenant console', () => {
  it('create: tenant, B01, full chart of accounts, station, owner with a temp password; audit has no secret', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    const body = newTenantBody();
    const res = await pcall(ctx.app, token, 'POST', '/tenants', body);
    expect(res.statusCode, res.body).toBe(201);
    const out = json(res);
    expect(out.temporaryPassword).toMatch(TEMP_PASSWORD_PATTERN);
    expect(out.tenant).toMatchObject({
      slug: body.slug,
      status: 'active',
      timezone: 'Asia/Riyadh',
      receiptFooterEn: 'Thank you for visiting',
      discountApprovalBp: 1000,
    });
    expect(out.tenant.branches).toMatchObject([{ code: 'B01', isActive: true }]);
    expect(out.tenant.owners[0]).toMatchObject({
      id: out.ownerId,
      mustChangePassword: true,
      email: body.owner.email,
    });
    const tid = out.tenant.id as string;
    const accs = await ctx.db
      .select({ n: count() })
      .from(accounts)
      .where(eq(accounts.tenantId, tid));
    expect(accs[0]?.n).toBe(CHART_OF_ACCOUNTS.length);
    expect(
      await ctx.db.select().from(kitchenStations).where(eq(kitchenStations.tenantId, tid)),
    ).toHaveLength(1);
    const [owner] = await ctx.db.select().from(users).where(eq(users.id, out.ownerId));
    expect(owner).toMatchObject({ role: 'owner', branchId: null, pinHash: null });
    expect(owner?.passwordHash).not.toContain(out.temporaryPassword);
    const hrs = ((owner?.tempPasswordExpiresAt?.getTime() ?? 0) - Date.now()) / 3_600_000;
    expect(hrs).toBeGreaterThan(71.9);
    expect(hrs).toBeLessThanOrEqual(72);
    // audit row without secrets
    const rows = await ctx.db
      .select()
      .from(platformAuditLog)
      .where(and(eq(platformAuditLog.tenantId, tid), eq(platformAuditLog.action, 'tenant.create')));
    expect(rows).toHaveLength(1);
    const dump = JSON.stringify(rows[0]);
    expect(dump).not.toContain(out.temporaryPassword);
    expect(dump).not.toMatch(/\$2[aby]\$/);
    expect(await auditCount('tenant.create', tid)).toBe(1);
  });

  it('atomic: a failure after provisioning leaves nothing', async () => {
    const body = newTenantBody();
    const id = newId();
    await expect(
      ctx.db.transaction(async (tx) => {
        await provisionTenant(
          tx,
          { ...(body as unknown as CreateTenantBody), id },
          { passwordHash: 'x', tempExpiresAt: new Date() },
        );
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await ctx.db.select().from(tenants).where(eq(tenants.id, id))).toHaveLength(0);
    expect(await ctx.db.select().from(accounts).where(eq(accounts.tenantId, id))).toHaveLength(0);
    expect(await ctx.db.select().from(branches).where(eq(branches.tenantId, id))).toHaveLength(0);
  });

  it('duplicate slug / owner email -> 409 with field; reserved slug and bad VAT -> 400; same id -> id_exists', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    const a = newTenantBody();
    expect((await pcall(ctx.app, token, 'POST', '/tenants', a)).statusCode).toBe(201);
    const dupSlug = await pcall(
      ctx.app,
      token,
      'POST',
      '/tenants',
      newTenantBody({ slug: a.slug }),
    );
    expect(dupSlug.statusCode).toBe(409);
    expect(errOf(dupSlug).details).toEqual({ reason: 'duplicate', field: 'slug' });
    const b = newTenantBody();
    const dupMail = await pcall(ctx.app, token, 'POST', '/tenants', {
      ...b,
      owner: { ...b.owner, email: a.owner.email.toUpperCase() },
    });
    expect(dupMail.statusCode).toBe(409);
    expect(errOf(dupMail).details).toEqual({ reason: 'duplicate', field: 'owner.email' });
    expect(
      (await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody({ slug: 'demo' }))).statusCode,
    ).toBe(400);
    expect(
      (await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody({ vatNumber: '123' })))
        .statusCode,
    ).toBe(400);
    const id = newId();
    expect(
      (await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody({ id }))).statusCode,
    ).toBe(201);
    const again = await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody({ id }));
    expect(again.statusCode).toBe(409);
    expect(errOf(again).details).toEqual({ reason: 'id_exists' });
  });

  it('list: search, status filter, keyset paging; detail; update with version', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    const tag = `srch${Date.now().toString(36)}`;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const b = newTenantBody({ nameEn: `${tag} shop ${i}` });
      const r = await pcall(ctx.app, token, 'POST', '/tenants', b);
      ids.push(json(r).tenant.id);
    }
    const p1 = json(await pcall(ctx.app, token, 'GET', `/tenants?q=${tag}&limit=2`));
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toMatch(/^v1:/);
    expect(p1.items[0]).toMatchObject({ branchCount: 1, status: 'active' });
    const p2 = json(
      await pcall(
        ctx.app,
        token,
        'GET',
        `/tenants?q=${tag}&limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`,
      ),
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect([...p1.items, ...p2.items].map((x: { id: string }) => x.id)).toEqual([...ids].reverse());
    expect((await pcall(ctx.app, token, 'GET', '/tenants?cursor=garbage')).statusCode).toBe(400);
    const byMail = json(
      await pcall(
        ctx.app,
        token,
        'GET',
        `/tenants?q=${encodeURIComponent(json(await pcall(ctx.app, token, 'GET', `/tenants/${ids[0]}`)).owners[0].email)}`,
      ),
    );
    expect(byMail.items.map((x: { id: string }) => x.id)).toEqual([ids[0]]);
    expect(
      json(await pcall(ctx.app, token, 'GET', `/tenants?q=${tag}&status=suspended`)).items,
    ).toHaveLength(0);
    // LIKE wildcards in q are escaped
    expect(json(await pcall(ctx.app, token, 'GET', '/tenants?q=%25%25zz')).items).toHaveLength(0);

    const id = ids[0] as string;
    const d = json(await pcall(ctx.app, token, 'GET', `/tenants/${id}`));
    const seqBefore =
      (await ctx.db.select().from(tenants).where(eq(tenants.id, id)))[0]?.changeSeq ?? 0;
    const upd = await pcall(ctx.app, token, 'PATCH', `/tenants/${id}`, {
      version: d.version,
      nameEn: 'Renamed',
      crNumber: '1010101010',
      receiptFooterEn: '',
    });
    expect(upd.statusCode, upd.body).toBe(200);
    expect(json(upd)).toMatchObject({
      nameEn: 'Renamed',
      crNumber: '1010101010',
      receiptFooterEn: null,
      version: d.version + 1,
    });
    expect(
      (await ctx.db.select().from(tenants).where(eq(tenants.id, id)))[0]?.changeSeq,
    ).toBeGreaterThan(seqBefore);
    const stale = await pcall(ctx.app, token, 'PATCH', `/tenants/${id}`, {
      version: d.version,
      nameEn: 'X',
    });
    expect(stale.statusCode).toBe(409);
    expect(errOf(stale).code).toBe('VERSION_CONFLICT');
    expect(errOf(stale).details).toEqual({ currentVersion: d.version + 1 });
    expect(
      (
        await pcall(ctx.app, token, 'PATCH', `/tenants/${id}`, {
          version: 2,
          logoUrl: `/uploads/${newId()}/x.png`,
        })
      ).statusCode,
    ).toBe(400);
    expect((await pcall(ctx.app, token, 'GET', `/tenants/${newId()}`)).statusCode).toBe(404);
    const audit = (
      await ctx.db
        .select()
        .from(platformAuditLog)
        .where(and(eq(platformAuditLog.tenantId, id), eq(platformAuditLog.action, 'tenant.update')))
    )[0];
    expect(audit?.before).toMatchObject({ nameEn: expect.stringContaining('shop') });
    expect(audit?.after).toMatchObject({ nameEn: 'Renamed' });
  });

  it('logo upload (multipart field "file") stores under the tenant dir and bumps the version', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    const created = json(await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody()));
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const { multipartFile } = await import('./m1-helpers');
    const mp = multipartFile(png, { filename: 'logo.png', contentType: 'image/png' });
    const res = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/tenants/${created.tenant.id}/logo`,
      headers: { ...bearer(token), 'content-type': mp.contentType },
      payload: mp.payload,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(json(res).logoUrl).toMatch(new RegExp(`^/uploads/${created.tenant.id}/.+\\.png$`));
    expect(json(res).version).toBe(created.tenant.version + 1);
    const bad = multipartFile(Buffer.from('not an image'), { filename: 'x.txt' });
    const r2 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/platform/tenants/${created.tenant.id}/logo`,
      headers: { ...bearer(token), 'content-type': bad.contentType },
      payload: bad.payload,
    });
    expect(r2.statusCode).toBe(400);
    expect(await auditCount('tenant.logo_upload', created.tenant.id)).toBe(1);
  });

  it('owner password reset: new temp password, sessions revoked, old password dead; other tenant owner is 404', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    const a = json(await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody()));
    const b = json(await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody()));
    const login = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: a.tenant.owners[0].email, password: a.temporaryPassword },
    });
    expect(login.statusCode, login.body).toBe(200);
    const reset = await pcall(
      ctx.app,
      token,
      'POST',
      `/tenants/${a.tenant.id}/owners/${a.ownerId}/reset-password`,
      {},
    );
    expect(reset.statusCode, reset.body).toBe(200);
    const r = json(reset);
    expect(r.temporaryPassword).toMatch(TEMP_PASSWORD_PATTERN);
    expect(r.temporaryPassword).not.toBe(a.temporaryPassword);
    expect(
      (
        await ctx.db
          .select()
          .from(refreshTokens)
          .where(and(eq(refreshTokens.userId, a.ownerId), eq(refreshTokens.tenantId, a.tenant.id)))
      ).every((x) => x.revokedAt),
    ).toBe(true);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: r.email, password: a.temporaryPassword },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: r.email, password: r.temporaryPassword },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await pcall(
          ctx.app,
          token,
          'POST',
          `/tenants/${b.tenant.id}/owners/${a.ownerId}/reset-password`,
          {},
        )
      ).statusCode,
    ).toBe(404);
    const row = (
      await ctx.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'tenant.owner_password_reset'))
    )[0];
    expect(JSON.stringify(row)).not.toContain(r.temporaryPassword);
  });

  it('usage counts a tenant with devices, users and no sales', async () => {
    const { token } = await adminToken(ctx.app, ctx.db);
    const t = await createTestTenant(ctx.db, 'usage');
    const { token: otoken } = await loginOwner(ctx.app, t);
    await registerDevice(ctx.app, otoken, 'pos', 'P');
    await registerDevice(ctx.app, otoken, 'kds', 'K');
    const res = await pcall(ctx.app, token, 'GET', `/tenants/${t.tenantId}/usage`);
    expect(res.statusCode, res.body).toBe(200);
    expect(json(res)).toMatchObject({
      tenantId: t.tenantId,
      branches: { active: 1, inactive: 0 },
      devices: { pos: 1, kds: 1, revoked: 0 },
      users: { active: 3, byRole: { owner: 1, cashier: 1, kitchen: 1, admin: 0, manager: 0 } },
      invoices30d: 0,
      creditNotes30d: 0,
      lastPushAt: null,
    });
    expect(json(res).lastOwnerLoginAt).not.toBeNull();
  });
});

describe('audit', () => {
  it('every platform route writes exactly one row and nothing leaks a secret', async () => {
    const a = await createAdmin(ctx.db);
    const login = await platformLogin(ctx.app, a.email);
    const token = login.json().accessToken as string;
    const count_ = async () =>
      (
        await ctx.db
          .select({ n: count() })
          .from(platformAuditLog)
          .where(eq(platformAuditLog.actorAdminId, a.id))
      )[0]?.n ?? 0;
    expect(await count_()).toBe(1);
    const created = json(await pcall(ctx.app, token, 'POST', '/tenants', newTenantBody()));
    const id = created.tenant.id as string;
    const steps: [string, () => Promise<{ statusCode: number }>][] = [
      ['list', () => pcall(ctx.app, token, 'GET', '/tenants')],
      ['view', () => pcall(ctx.app, token, 'GET', `/tenants/${id}`)],
      ['usage', () => pcall(ctx.app, token, 'GET', `/tenants/${id}/usage`)],
      [
        'update',
        () =>
          pcall(ctx.app, token, 'PATCH', `/tenants/${id}`, {
            version: created.tenant.version,
            nameEn: 'Audited',
          }),
      ],
      [
        'suspend',
        () => pcall(ctx.app, token, 'POST', `/tenants/${id}/suspend`, { reason: 'unpaid' }),
      ],
      ['reactivate', () => pcall(ctx.app, token, 'POST', `/tenants/${id}/reactivate`, {})],
      [
        'reset',
        () =>
          pcall(
            ctx.app,
            token,
            'POST',
            `/tenants/${id}/owners/${created.ownerId}/reset-password`,
            {},
          ),
      ],
      ['audit', () => pcall(ctx.app, token, 'GET', '/audit')],
    ];
    for (const [name, fn] of steps) {
      const before = await count_();
      expect((await fn()).statusCode, name).toBe(200);
      expect(await count_(), name).toBe(before + 1);
    }
    // failed reads write nothing
    const before = await count_();
    expect((await pcall(ctx.app, token, 'GET', `/tenants/${newId()}`)).statusCode).toBe(404);
    expect(await count_()).toBe(before);
    const rows = await ctx.db
      .select()
      .from(platformAuditLog)
      .where(eq(platformAuditLog.actorAdminId, a.id));
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(created.temporaryPassword);
    expect(dump).not.toMatch(/\$2[aby]\$/);
    expect(dump).not.toMatch(/passwordHash|temporaryPassword/);
    const list = json(await pcall(ctx.app, token, 'GET', `/audit?tenantId=${id}&limit=2`));
    expect(list.items).toHaveLength(2);
    expect(list.nextCursor).toMatch(/^v1:/);
    expect(list.items[0].tenantNameEn).toBe('Audited');
    expect(findSecretLeak(list)).toBeNull();
    const filtered = json(
      await pcall(ctx.app, token, 'GET', `/audit?action=tenant.suspend&actorId=${a.id}`),
    );
    expect(filtered.items).toHaveLength(1);
    const today = new Date().toISOString().slice(0, 10);
    expect(
      json(await pcall(ctx.app, token, 'GET', `/audit?from=${today}&to=${today}&actorId=${a.id}`))
        .items.length,
    ).toBeGreaterThan(5);
    expect(
      json(
        await pcall(ctx.app, token, 'GET', `/audit?from=2020-01-01&to=2020-01-02&actorId=${a.id}`),
      ).items,
    ).toHaveLength(0);
  });

  it('generateTempPassword matches the contract pattern', () => {
    for (let i = 0; i < 50; i++) expect(generateTempPassword()).toMatch(TEMP_PASSWORD_PATTERN);
  });
});
