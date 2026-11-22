/* eslint-disable @typescript-eslint/no-explicit-any */
import { newId } from '@diyaf/shared';
import { count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refreshTokens, syncOps, tenants, users } from '../src/db/schema';
import { invalidateAccessCache } from '../src/lib/access';
import { hashPassword } from '../src/lib/passwords';
import { createProjector } from '../src/routes/kds/projector';
import { publishDomainEvent } from '../src/services/events';
import {
  bearer,
  claimsFor,
  cookieOf,
  createTestApp,
  forgeJwt,
  registerDevice,
  type TestCtx,
} from './helpers';
import { api, errOf, json } from './m1-helpers';
import { createFixture, op, pushOps, pushRaw, shiftOpenPayload } from './m2-helpers';
import { adminToken, newTenantBody, pcall } from './m14-helpers';

/** M14.1 §20.3/§20.4: forced password change, suspended tenants, inactive branches on every auth path. */
let ctx: TestCtx;
let ptoken: string;
beforeAll(async () => {
  ctx = await createTestApp();
  ptoken = (await adminToken(ctx.app, ctx.db)).token;
});
afterAll(async () => ctx.close());

const get = (token: string, url: string) =>
  ctx.app.inject({ method: 'GET', url: `${api}${url}`, headers: bearer(token) });
const login = (email: string, password: string) =>
  ctx.app.inject({ method: 'POST', url: `${api}/auth/login`, payload: { email, password } });
const refresh = (cookie: string) =>
  ctx.app.inject({
    method: 'POST',
    url: `${api}/auth/refresh`,
    cookies: { diyaf_rt: cookie },
  });

describe('forced password change (#165)', () => {
  async function provision() {
    const body = newTenantBody();
    const res: any = json(await pcall(ctx.app, ptoken, 'POST', '/tenants', body));
    return { ...res, email: body.owner.email as string } as any;
  }

  it('temp login -> pwc token: 403 password_change_required everywhere but /auth/me and change-password', async () => {
    const p = await provision();
    const l = await login(p.email, p.temporaryPassword);
    expect(l.statusCode, l.body).toBe(200);
    expect(l.json().user.mustChangePassword).toBe(true);
    const tok = l.json().accessToken as string;
    for (const url of ['/settings', '/branches', '/users', '/devices', '/opening-balances']) {
      const r = await get(tok, url);
      expect(r.statusCode, url).toBe(403);
      expect(errOf(r).details).toEqual({ reason: 'password_change_required' });
    }
    expect((await get(tok, '/auth/me')).json().mustChangePassword).toBe(true);

    // refresh re-reads the flag: still pwc
    const r2 = await refresh(cookieOf(l)?.value as string);
    expect(r2.statusCode).toBe(200);
    expect(r2.json().user.mustChangePassword).toBe(true);
    expect((await get(r2.json().accessToken, '/settings')).statusCode).toBe(403);

    // change-password
    const NEW = 'Brand-New-Pass-1';
    const call = (body: object, t = tok) =>
      ctx.app.inject({
        method: 'POST',
        url: `${api}/auth/change-password`,
        headers: bearer(t),
        payload: body,
      });
    expect((await call({ currentPassword: 'wrong-wrong', newPassword: NEW })).statusCode).toBe(401);
    expect(
      (await call({ currentPassword: p.temporaryPassword, newPassword: p.temporaryPassword }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call({ currentPassword: p.temporaryPassword, newPassword: 'short' })).statusCode,
    ).toBe(400);
    const ok = await call({ currentPassword: p.temporaryPassword, newPassword: NEW });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().user.mustChangePassword).toBe(false);
    expect((await get(ok.json().accessToken, '/settings')).statusCode).toBe(200);
    expect(cookieOf(ok)?.value).toBeTruthy();
    // every earlier refresh family is revoked; the new cookie works
    expect((await refresh(cookieOf(r2)?.value as string)).statusCode).toBe(401);
    const r3 = await refresh(cookieOf(ok)?.value as string);
    expect(r3.statusCode).toBe(200);
    expect(r3.json().user.mustChangePassword).toBe(false);
    expect((await get(r3.json().accessToken, '/settings')).statusCode).toBe(200);
    // the temporary password is dead, the new one works, flags are cleared
    expect((await login(p.email, p.temporaryPassword)).statusCode).toBe(401);
    expect((await login(p.email, NEW)).statusCode).toBe(200);
    const [row] = await ctx.db.select().from(users).where(eq(users.id, p.ownerId));
    expect(row).toMatchObject({ mustChangePassword: false, tempPasswordExpiresAt: null });
  });

  it('an owner reset and the forced change kill earlier tenant tokens', async () => {
    const f = await createFixture(ctx, 'stale');
    await new Promise((r) => setTimeout(r, 1100));
    const reset = await pcall(
      ctx.app,
      ptoken,
      'POST',
      `/tenants/${f.tenant.tenantId}/owners/${f.tenant.ownerId}/reset-password`,
      {},
    );
    expect(reset.statusCode, reset.body).toBe(200);
    // the owner's earlier (non-pwc) access token is dead
    expect((await get(f.ownerToken, '/settings')).statusCode).toBe(401);
    const l = await login(f.tenant.ownerEmail, json(reset).temporaryPassword);
    const pwc = l.json().accessToken as string;
    expect((await get(pwc, '/auth/me')).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 1100));
    const ch = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/change-password`,
      headers: bearer(pwc),
      payload: {
        currentPassword: json(reset).temporaryPassword,
        newPassword: 'Another-New-Pass-1',
      },
    });
    expect(ch.statusCode, ch.body).toBe(200);
    expect((await get(pwc, '/auth/me')).statusCode).toBe(401);
    expect((await get(ch.json().accessToken, '/settings')).statusCode).toBe(200);
  });

  it('a missing or soft-deleted tenant is blocked', async () => {
    const f = await createFixture(ctx, 'deleted');
    await ctx.db
      .update(tenants)
      .set({ deletedAt: new Date() })
      .where(eq(tenants.id, f.tenant.tenantId));
    invalidateAccessCache(f.tenant.tenantId);
    const r = await get(f.ownerToken, '/settings');
    expect(r.statusCode).toBe(403);
    expect(errOf(r).code).toBe('TENANT_SUSPENDED');
    expect((await get(f.dev.token, '/sync/pull')).statusCode).toBe(401);
  });

  it('an expired temporary password fails login with reason only after the password matched', async () => {
    const p = await provision();
    await ctx.db
      .update(users)
      .set({ tempPasswordExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(users.id, p.ownerId));
    const bad = await login(p.email, 'not-the-password');
    expect(bad.statusCode).toBe(401);
    expect(errOf(bad).details).toBeUndefined();
    const expired = await login(p.email, p.temporaryPassword);
    expect(expired.statusCode).toBe(401);
    expect(errOf(expired)).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      details: { reason: 'temp_password_expired' },
    });
    // the console reset issues a fresh one
    const reset = json(
      await pcall(
        ctx.app,
        ptoken,
        'POST',
        `/tenants/${p.tenant.id}/owners/${p.ownerId}/reset-password`,
        {},
      ),
    );
    expect((await login(p.email, reset.temporaryPassword)).statusCode).toBe(200);
  });

  it('change-password refuses a PIN session; a Staff password edit clears the temporary flags', async () => {
    const f = await createFixture(ctx, 'pwc');
    const pin = forgeJwt(
      claimsFor(f.tenant, {
        amr: 'pin',
        role: 'cashier',
        sub: f.tenant.cashierId,
        did: f.dev.id,
        bid: f.tenant.branchId,
      }),
    );
    const r = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/change-password`,
      headers: bearer(pin),
      payload: { currentPassword: 'x', newPassword: 'Another-Pass-1' },
    });
    expect(r.statusCode).toBe(403);
    const adminId = newId();
    await ctx.db.insert(users).values({
      id: adminId,
      tenantId: f.tenant.tenantId,
      changeSeq: 0,
      branchId: null,
      nameAr: 'م',
      nameEn: 'Adm',
      email: `adm-${adminId}@t.test`,
      passwordHash: await hashPassword('Old-Password-1'),
      role: 'admin',
      mustChangePassword: true,
      tempPasswordExpiresAt: new Date(Date.now() + 3_600_000),
    });
    const patch = await f.A.patch(`/users/${adminId}`, {
      version: 1,
      password: 'Staff-Set-Pass-1',
    });
    expect(patch.statusCode, patch.body).toBe(200);
    const [row] = await ctx.db.select().from(users).where(eq(users.id, adminId));
    expect(row).toMatchObject({ mustChangePassword: false, tempPasswordExpiresAt: null });
  });
});

describe('suspended tenant (#158)', () => {
  it('login / refresh / PIN session / device pull, push, /device/me, pin-login, stream -> 403 TENANT_SUSPENDED; reactivate restores all; queued push applies', async () => {
    const f = await createFixture(ctx, 'susp');
    const kds = await registerDevice(ctx.app, f.ownerToken, 'kds', 'KDS');
    const tid = f.tenant.tenantId;
    // sessions before the block
    const l = await login(f.tenant.ownerEmail, f.tenant.ownerPassword);
    const ownerCookie = cookieOf(l)?.value as string;
    const pinRes = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(f.dev.token),
      payload: { userId: f.tenant.cashierId, pin: f.tenant.cashierPin },
    });
    expect(pinRes.statusCode, pinRes.body).toBe(200);
    const pinToken = pinRes.json().accessToken as string;
    expect((await get(f.ownerToken, '/settings')).statusCode).toBe(200);
    const opsBefore =
      (await ctx.db.select({ n: count() }).from(syncOps).where(eq(syncOps.tenantId, tid)))[0]?.n ??
      0;

    const s = await pcall(ctx.app, ptoken, 'POST', `/tenants/${tid}/suspend`, {
      reason: 'unpaid invoice',
    });
    expect(s.statusCode, s.body).toBe(200);
    expect(json(s)).toMatchObject({ status: 'suspended', suspendedReason: 'unpaid invoice' });
    expect(json(s).suspendedAt).toBeTruthy();
    // every live refresh token of the tenant was revoked
    const rows = await ctx.db.select().from(refreshTokens).where(eq(refreshTokens.tenantId, tid));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
    expect((await refresh(ownerCookie)).statusCode).toBe(401);

    const blocked = (r: { statusCode: number; json: () => any }, what: string) => {
      expect(r.statusCode, what).toBe(403);
      expect(r.json().error.code, what).toBe('TENANT_SUSPENDED');
    };
    blocked(await login(f.tenant.ownerEmail, f.tenant.ownerPassword), 'login');
    expect((await login(f.tenant.ownerEmail, 'wrong-password')).statusCode).toBe(401); // no oracle
    blocked(await get(f.ownerToken, '/settings'), 'pwd token');
    blocked(await get(pinToken, '/auth/me'), 'pin token');
    blocked(await get(f.dev.token, '/sync/pull'), 'pull');
    blocked(await get(f.dev.token, '/device/me'), 'device/me');
    blocked(await get(kds.body.deviceToken, '/kds/stream'), 'stream');
    blocked(await get(kds.body.deviceToken, '/kds/tickets'), 'tickets');
    blocked(
      await ctx.app.inject({
        method: 'POST',
        url: `${api}/auth/pin-login`,
        headers: bearer(f.dev.token),
        payload: { userId: f.tenant.cashierId, pin: f.tenant.cashierPin },
      }),
      'pin-login',
    );
    const shiftOp = op('shift', 'open', shiftOpenPayload(f));
    blocked(await pushRaw(ctx.app, f.dev.token, { deviceId: f.dev.id, ops: [shiftOp] }), 'push');
    expect(
      (await ctx.db.select({ n: count() }).from(syncOps).where(eq(syncOps.tenantId, tid)))[0]?.n,
    ).toBe(opsBefore);
    // suspend is idempotent
    expect(
      (await pcall(ctx.app, ptoken, 'POST', `/tenants/${tid}/suspend`, { reason: 'again' }))
        .statusCode,
    ).toBe(200);
    // the console still works for the tenant (reset while suspended)
    const d = json(await pcall(ctx.app, ptoken, 'GET', `/tenants/${tid}`));
    expect(d.status).toBe('suspended');
    // health and uploads are never blocked
    expect((await ctx.app.inject({ method: 'GET', url: `${api}/health` })).statusCode).toBe(200);

    // reactivate: everything works again and the queued push applies
    const re = await pcall(ctx.app, ptoken, 'POST', `/tenants/${tid}/reactivate`, {});
    expect(re.statusCode, re.body).toBe(200);
    expect(json(re)).toMatchObject({ status: 'active', suspendedAt: null, suspendedReason: null });
    expect((await login(f.tenant.ownerEmail, f.tenant.ownerPassword)).statusCode).toBe(200);
    expect((await get(f.ownerToken, '/settings')).statusCode).toBe(200);
    expect((await get(pinToken, '/auth/me')).statusCode).toBe(200);
    expect((await get(f.dev.token, '/sync/pull')).statusCode).toBe(200);
    expect((await get(f.dev.token, '/device/me')).statusCode).toBe(200);
    const applied = await pushOps(ctx.app, f.dev, [shiftOp]);
    expect(applied.results[0]?.status).toBe('applied');
    expect(
      (await pcall(ctx.app, ptoken, 'POST', `/tenants/${tid}/reactivate`, {})).statusCode,
    ).toBe(200);
  });

  it('refresh of a still-live token after a direct suspend: 403, cookie cleared, family revoked', async () => {
    const f = await createFixture(ctx, 'susp2');
    const l = await login(f.tenant.ownerEmail, f.tenant.ownerPassword);
    const cookie = cookieOf(l)?.value as string;
    await ctx.db
      .update(tenants)
      .set({ status: 'suspended', suspendedAt: new Date() })
      .where(eq(tenants.id, f.tenant.tenantId));
    invalidateAccessCache(f.tenant.tenantId);
    const r = await refresh(cookie);
    expect(r.statusCode).toBe(403);
    expect(errOf(r).code).toBe('TENANT_SUSPENDED');
    expect(cookieOf(r)?.value).toBe('');
    await ctx.db
      .update(tenants)
      .set({ status: 'active', suspendedAt: null })
      .where(eq(tenants.id, f.tenant.tenantId));
    invalidateAccessCache(f.tenant.tenantId);
    expect((await refresh(cookie)).statusCode).toBe(401); // revoked family
  });

  it('suspend ends open SSE streams of the tenant (projector) and leaves other tenants alone', () => {
    const ended: string[] = [];
    const projector = createProjector(ctx.db);
    const mk = (tenantId: string, branchId: string, name: string) => ({
      deviceId: name,
      deviceType: 'kds' as const,
      view: 'kds' as const,
      tenantId,
      branchId,
      send: () => undefined,
      end: () => ended.push(name),
    });
    const [T1, T2, B1, B2, B3] = [newId(), newId(), newId(), newId(), newId()];
    projector.register(mk(T1, B1, 't1b1'));
    projector.register(mk(T1, B2, 't1b2'));
    projector.register(mk(T2, B3, 't2b3'));
    publishDomainEvent({ type: 'access.blocked', tenantId: T1, branchId: B1 });
    expect(ended).toEqual(['t1b1']);
    publishDomainEvent({ type: 'access.blocked', tenantId: T1, branchId: null });
    expect([...ended].sort()).toEqual(['t1b1', 't1b1', 't1b2']);
    expect(ended).not.toContain('t2b3');
    projector.closeAll();
  });
});

describe('inactive branch (#160)', () => {
  it('deactivation with a live device -> 200; branch-bound users and devices blocked; tenant-wide and other branches unaffected; reactivate restores', async () => {
    const f = await createFixture(ctx, 'binact');
    const b2 = json(await f.A.post('/branches', { nameAr: 'ب', nameEn: 'B2' }));
    const dev2 = json(await f.A.post('/devices', { name: 'POS2', type: 'pos', branchId: b2.id }));
    // a branch-bound admin of B2 with a password and a live session
    const adminId = newId();
    const email = `bb-${adminId}@t.test`;
    await ctx.db.insert(users).values({
      id: adminId,
      tenantId: f.tenant.tenantId,
      changeSeq: 0,
      branchId: b2.id,
      nameAr: 'م',
      nameEn: 'BB',
      email,
      passwordHash: await hashPassword('BB-Password-1'),
      role: 'admin',
    });
    const bbLogin = await login(email, 'BB-Password-1');
    expect(bbLogin.statusCode, bbLogin.body).toBe(200);
    const bbToken = bbLogin.json().accessToken as string;
    const bbCookie = cookieOf(bbLogin)?.value as string;
    expect((await get(bbToken, '/settings')).statusCode).toBe(200);
    expect((await get(dev2.deviceToken, '/sync/pull')).statusCode).toBe(200);

    const off = await f.A.patch(`/branches/${b2.id}`, { version: 1, isActive: false });
    expect(off.statusCode, off.body).toBe(200);

    const blocked = (r: { statusCode: number; json: () => any }, what: string) => {
      expect(r.statusCode, what).toBe(403);
      expect(r.json().error.code, what).toBe('BRANCH_INACTIVE');
    };
    blocked(await login(email, 'BB-Password-1'), 'bb login');
    expect((await login(email, 'wrong-password')).statusCode).toBe(401);
    blocked(await get(bbToken, '/settings'), 'bb token');
    expect((await refresh(bbCookie)).statusCode).toBe(401); // revoked with the branch
    blocked(await get(dev2.deviceToken, '/sync/pull'), 'device of B2');
    blocked(await get(dev2.deviceToken, '/device/me'), 'device/me of B2');
    // tenant-wide owner, other branch devices and users are unaffected
    expect((await login(f.tenant.ownerEmail, f.tenant.ownerPassword)).statusCode).toBe(200);
    expect((await get(f.ownerToken, '/settings')).statusCode).toBe(200);
    expect((await get(f.dev.token, '/sync/pull')).statusCode).toBe(200);
    // the device was NOT revoked
    const devs = json(await f.A.get('/devices'));
    expect(devs.items.find((d: any) => d.id === dev2.device.id).revokedAt).toBeNull();

    const cur = json(await f.A.get(`/branches/${b2.id}`));
    const on = await f.A.patch(`/branches/${b2.id}`, { version: cur.version, isActive: true });
    expect(on.statusCode, on.body).toBe(200);
    expect((await login(email, 'BB-Password-1')).statusCode).toBe(200);
    expect((await get(dev2.deviceToken, '/sync/pull')).statusCode).toBe(200);
  });

  it('TENANT_SUSPENDED wins over BRANCH_INACTIVE', async () => {
    const f = await createFixture(ctx, 'prec');
    const b2 = json(await f.A.post('/branches', { nameAr: 'ب', nameEn: 'B2' }));
    const dev2 = json(await f.A.post('/devices', { name: 'POS2', type: 'pos', branchId: b2.id }));
    await f.A.patch(`/branches/${b2.id}`, { version: 1, isActive: false });
    await ctx.db
      .update(tenants)
      .set({ status: 'suspended', suspendedAt: new Date() })
      .where(eq(tenants.id, f.tenant.tenantId));
    invalidateAccessCache(f.tenant.tenantId);
    const r = await get(dev2.deviceToken, '/sync/pull');
    expect(r.json().error.code).toBe('TENANT_SUSPENDED');
  });
});
