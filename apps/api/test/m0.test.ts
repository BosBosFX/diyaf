import { DEFAULT_PIH } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { tenants } from '../src/db/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bearer,
  createTestApp,
  createTestTenant,
  loginOwner,
  registerDevice,
  type TestCtx,
  type TestTenant,
} from './helpers';

const api = '/api/v1';
let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
});
afterAll(async () => {
  await ctx.close();
});

function cookieOf(res: { cookies: { name: string; value: string }[] }) {
  return res.cookies.find((c) => c.name === 'diyaf_rt');
}

describe('health', () => {
  it('reports db ok', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: `${api}/health` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', db: 'ok' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });
});

describe('auth', () => {
  it('logs in, sets the refresh cookie and serves /me', async () => {
    const { res, token } = await loginOwner(ctx.app, a);
    expect(res.statusCode).toBe(200);
    expect(res.json().expiresIn).toBe(900);
    const c = cookieOf(res);
    expect(c).toMatchObject({ httpOnly: true, path: '/api/v1/auth', sameSite: 'Strict' });
    const me = await ctx.app.inject({
      method: 'GET',
      url: `${api}/auth/me`,
      headers: bearer(token),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      id: a.ownerId,
      tenantId: a.tenantId,
      role: 'owner',
      amr: 'pwd',
      deviceId: null,
    });
  });

  it('rejects bad credentials with the error envelope', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: a.ownerEmail, password: 'wrong-password' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(res.json().error.requestId).toBeTruthy();
  });

  it('returns VALIDATION_FAILED with issues for a bad body', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: 'nope', password: 'x' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
    expect(Array.isArray(res.json().error.details)).toBe(true);
  });

  it('rejects missing and garbage bearer tokens', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: `${api}/auth/me` })).statusCode).toBe(401);
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/auth/me`,
      headers: bearer('garbage'),
    });
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const { res: loginRes } = await loginOwner(ctx.app, a);
    const rt1 = cookieOf(loginRes)!.value;
    const r1 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt1 },
    });
    expect(r1.statusCode).toBe(200);
    const rt2 = cookieOf(r1)!.value;
    expect(rt2).not.toBe(rt1);
    // replaying the old token: rejected, and the family (rt2) dies too
    const replay = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt1 },
    });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('UNAUTHENTICATED');
    const r2 = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt2 },
    });
    expect(r2.statusCode).toBe(401);
  });

  it('logout revokes the family and clears the cookie', async () => {
    const { res: loginRes } = await loginOwner(ctx.app, a);
    const rt = cookieOf(loginRes)!.value;
    const out = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/logout`,
      cookies: { diyaf_rt: rt },
    });
    expect(out.statusCode).toBe(204);
    const again = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt },
    });
    expect(again.statusCode).toBe(401);
  });
});

describe('devices and PIN sessions', () => {
  it('registers devices with sequential codes, then device/me, staff and pin-login work', async () => {
    const { token } = await loginOwner(ctx.app, a);
    const p1 = await registerDevice(ctx.app, token, 'pos', 'Counter 1');
    expect(p1.res.statusCode).toBe(201);
    expect(p1.body.device.code).toBe('P01');
    expect(p1.body.deviceToken).toMatch(/^dvt_/);
    expect(p1.res.json().invoiceChain).toEqual({ lastCounter: 0, lastHash: DEFAULT_PIH });
    const p2 = await registerDevice(ctx.app, token, 'pos', 'Counter 2');
    expect(p2.body.device.code).toBe('P02');
    const k1 = await registerDevice(ctx.app, token, 'kds', 'Kitchen');
    expect(k1.body.device.code).toBe('K01');

    const dt = p1.body.deviceToken;
    const me = await ctx.app.inject({
      method: 'GET',
      url: `${api}/device/me`,
      headers: bearer(dt),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      device: { code: 'P01', type: 'pos' },
      tenant: { id: a.tenantId, vatNumber: '300000000000003' },
      branch: { id: a.branchId, code: 'B01' },
      invoiceChain: { lastCounter: 0, lastHash: DEFAULT_PIH },
    });

    const staff = await ctx.app.inject({
      method: 'GET',
      url: `${api}/device/staff`,
      headers: bearer(dt),
    });
    const items = staff.json().items as { id: string; role: string }[];
    expect(items.map((i) => i.id).sort()).toEqual([a.cashierId, a.kitchenId].sort());
    expect(JSON.stringify(staff.json())).not.toMatch(/hash/i);

    const pin = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dt),
      payload: { userId: a.cashierId, pin: a.cashierPin },
    });
    expect(pin.statusCode).toBe(200);
    expect(pin.json().user).toMatchObject({
      amr: 'pin',
      role: 'cashier',
      deviceId: p1.body.device.id,
    });
    expect(pin.json().expiresIn).toBe(12 * 3600);
    expect(cookieOf(pin)).toBeUndefined();

    const bad = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dt),
      payload: { userId: a.cashierId, pin: '9999' },
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('INVALID_CREDENTIALS');

    // a PIN JWT can never reach back-office routes
    const pinToken = pin.json().accessToken as string;
    const denied = await ctx.app.inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(pinToken),
      payload: { name: 'x', type: 'pos' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('FORBIDDEN');
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/devices`, headers: bearer(pinToken) }))
        .statusCode,
    ).toBe(403);
    // device tokens are not user sessions either
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/devices`, headers: bearer(dt) }))
        .statusCode,
    ).toBe(403);
    // and user JWTs are not device sessions
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/device/me`, headers: bearer(token) }))
        .statusCode,
    ).toBe(403);
  });

  it('a revoked device gets 401 DEVICE_REVOKED; codes are never reused', async () => {
    const { token } = await loginOwner(ctx.app, a);
    const reg = await registerDevice(ctx.app, token, 'pos', 'Temp');
    const code = reg.body.device.code;
    const rev = await ctx.app.inject({
      method: 'POST',
      url: `${api}/devices/${reg.body.device.id}/revoke`,
      headers: bearer(token),
    });
    expect(rev.statusCode).toBe(200);
    expect(rev.json().revokedAt).toBeTruthy();
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/device/me`,
      headers: bearer(reg.body.deviceToken),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('DEVICE_REVOKED');
    const next = await registerDevice(ctx.app, token, 'pos', 'Replacement');
    expect(next.body.device.code).not.toBe(code);
  });

  it('assigns unique codes under concurrent registration', async () => {
    const t = await createTestTenant(ctx.db, 'C');
    const { token } = await loginOwner(ctx.app, t);
    const results = await Promise.all(
      [1, 2, 3, 4].map((i) => registerDevice(ctx.app, token, 'pos', `D${i}`)),
    );
    expect(results.map((r) => r.body.device.code).sort()).toEqual(['P01', 'P02', 'P03', 'P04']);
  });

  it('rejects an unknown device token', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/device/me`,
      headers: bearer('dvt_nope'),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });
});

describe('tenant isolation', () => {
  it('tenant A cannot see, revoke or PIN-login into tenant B', async () => {
    const { token: tokenA } = await loginOwner(ctx.app, a);
    const { token: tokenB } = await loginOwner(ctx.app, b);
    const devB = await registerDevice(ctx.app, tokenB, 'pos', 'B counter');

    const list = await ctx.app.inject({
      method: 'GET',
      url: `${api}/devices`,
      headers: bearer(tokenA),
    });
    const ids = (list.json().items as { id: string }[]).map((d) => d.id);
    expect(ids).not.toContain(devB.body.device.id);

    const rev = await ctx.app.inject({
      method: 'POST',
      url: `${api}/devices/${devB.body.device.id}/revoke`,
      headers: bearer(tokenA),
    });
    expect(rev.statusCode).toBe(404);

    // B's device cannot PIN-login as A's cashier
    const pin = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(devB.body.deviceToken),
      payload: { userId: a.cashierId, pin: a.cashierPin },
    });
    expect(pin.statusCode).toBe(401);
    // and B's device staff list contains only B's users
    const staff = await ctx.app.inject({
      method: 'GET',
      url: `${api}/device/staff`,
      headers: bearer(devB.body.deviceToken),
    });
    const staffIds = (staff.json().items as { id: string }[]).map((s) => s.id);
    expect(staffIds).toContain(b.cashierId);
    expect(staffIds).not.toContain(a.cashierId);

    // a foreign branchId in the body is not accepted
    const reg = await ctx.app.inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(tokenA),
      payload: { name: 'x', type: 'pos', branchId: b.branchId },
    });
    expect(reg.statusCode).toBe(404);
  });
});

describe('rate limiting', () => {
  it('limits login attempts with RATE_LIMITED', async () => {
    const limited = await createTestApp({ login: 3, pin: 3 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await limited.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: 'x@y.com', password: 'wrongwrong' },
        });
        codes.push(r.statusCode);
        if (r.statusCode === 429) expect(r.json().error.code).toBe('RATE_LIMITED');
      }
      expect(codes).toEqual([401, 401, 401, 429, 429]);
    } finally {
      await limited.close();
    }
  });

  it('a rotated X-Forwarded-For cannot bypass the limiter when trustProxy is off', async () => {
    const limited = await createTestApp({ login: 3, pin: 3 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await limited.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          headers: { 'x-forwarded-for': `10.0.0.${i + 1}` },
          payload: { email: 'x@y.com', password: 'wrongwrong' },
        });
        codes.push(r.statusCode);
      }
      expect(codes).toEqual([401, 401, 401, 429, 429]);
    } finally {
      await limited.close();
    }
  });

  it('pin-login limiter ignores the case/whitespace of the Bearer scheme', async () => {
    const limited = await createTestApp({ login: 1000, pin: 3 });
    try {
      const { token } = await loginOwner(limited.app, a);
      const reg = await registerDevice(limited.app, token, 'pos', 'Limiter');
      const dt = reg.body.deviceToken;
      const schemes = ['Bearer', 'bearer', 'BEARER', 'bEaReR', 'Bearer'];
      const codes: number[] = [];
      for (const scheme of schemes) {
        const r = await limited.app.inject({
          method: 'POST',
          url: `${api}/auth/pin-login`,
          headers: { authorization: `${scheme}  ${dt} ` },
          payload: { userId: a.cashierId, pin: '9999' },
        });
        codes.push(r.statusCode);
      }
      expect(codes).toEqual([401, 401, 401, 429, 429]);
    } finally {
      await limited.close();
    }
  });
});

describe('session lifetime', () => {
  it('a PIN JWT stops working once its device is revoked', async () => {
    const { token } = await loginOwner(ctx.app, a);
    const reg = await registerDevice(ctx.app, token, 'pos', 'PinDev');
    const pin = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(reg.body.deviceToken),
      payload: { userId: a.cashierId, pin: a.cashierPin },
    });
    const pinToken = pin.json().accessToken as string;
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(pinToken) }))
        .statusCode,
    ).toBe(200);
    await ctx.app.inject({
      method: 'POST',
      url: `${api}/devices/${reg.body.device.id}/revoke`,
      headers: bearer(token),
    });
    const after = await ctx.app.inject({
      method: 'GET',
      url: `${api}/auth/me`,
      headers: bearer(pinToken),
    });
    expect(after.statusCode).toBe(401);
    expect(after.json().error.code).toBe('DEVICE_REVOKED');
  });

  it('a device of a suspended tenant is refused', async () => {
    const t = await createTestTenant(ctx.db, 'S');
    const { token } = await loginOwner(ctx.app, t);
    const reg = await registerDevice(ctx.app, token, 'pos', 'S1');
    await ctx.db
      .update(tenants)
      .set({ status: 'suspended', suspendedAt: new Date() })
      .where(eq(tenants.id, t.tenantId));
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/device/me`,
      headers: bearer(reg.body.deviceToken),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('TENANT_SUSPENDED');
  });
});
