import type { InjectOptions } from 'fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema';
import {
  bearer,
  claimsFor,
  cookieOf,
  createTestApp,
  createTestTenant,
  forgeJwt,
  loginOwner,
  registerDevice,
  type TestCtx,
  type TestTenant,
} from './helpers';

const api = '/api/v1';
let ctx: TestCtx;
let t: TestTenant;
let tokenOwner: string;
let dev: Awaited<ReturnType<typeof registerDevice>>['body'];

const inject = (opts: InjectOptions) => ctx.app.inject(opts);
const get = (url: string, headers?: Record<string, string>) =>
  inject({ method: 'GET', url: `${api}${url}`, headers });

beforeAll(async () => {
  ctx = await createTestApp();
  t = await createTestTenant(ctx.db, 'Auth');
  tokenOwner = (await loginOwner(ctx.app, t)).token;
  dev = (await registerDevice(ctx.app, tokenOwner)).body;
});
afterAll(async () => {
  await ctx.close();
});

describe('bearer parsing and JWT integrity', () => {
  it.each([
    ['no header', undefined],
    ['empty bearer', 'Bearer '],
    ['wrong scheme', 'Basic abc'],
    ['garbage', 'Bearer not.a.jwt'],
    ['two segments', 'Bearer aaa.bbb'],
  ])('rejects %s with 401 UNAUTHENTICATED', async (_n, header) => {
    const res = await get('/auth/me', header === undefined ? undefined : { authorization: header });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('accepts the valid token (control)', async () => {
    expect((await get('/auth/me', bearer(tokenOwner))).statusCode).toBe(200);
    expect((await get('/auth/me', bearer(forgeJwt(claimsFor(t))))).statusCode).toBe(200);
  });

  it('rejects a tampered signature', async () => {
    const [h, p, s] = tokenOwner.split('.');
    const flipped = s!.slice(0, -2) + (s!.endsWith('AA') ? 'BB' : 'AA');
    for (const tok of [`${h}.${p}.${flipped}`, `${h}.${p}.`]) {
      const res = await get('/auth/me', bearer(tok));
      expect(res.statusCode).toBe(401);
    }
  });

  it('rejects a tampered payload (privilege escalation to another tenant)', async () => {
    const [h, , s] = tokenOwner.split('.');
    const evil = Buffer.from(JSON.stringify(claimsFor(t, { tid: 'x', role: 'owner' }))).toString(
      'base64url',
    );
    expect((await get('/auth/me', bearer(`${h}.${evil}.${s}`))).statusCode).toBe(401);
  });

  it('rejects a token signed with another secret', async () => {
    const tok = forgeJwt(claimsFor(t), { secret: 'a-different-secret-0123456789-abcdefghijk' });
    expect((await get('/auth/me', bearer(tok))).statusCode).toBe(401);
  });

  it('rejects alg=none', async () => {
    const res = await get('/auth/me', bearer(forgeJwt(claimsFor(t), { alg: 'none' })));
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects wrong-alg tokens (HS384/HS512 signed with the real secret)', async () => {
    for (const alg of ['HS384', 'HS512']) {
      const res = await get('/auth/me', bearer(forgeJwt(claimsFor(t), { alg })));
      expect(res.statusCode, alg).toBe(401);
    }
  });

  it('expired access token is 401 TOKEN_EXPIRED', async () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    const tok = forgeJwt(claimsFor(t, { iat: past - 900, exp: past }));
    const res = await get('/auth/me', bearer(tok));
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('TOKEN_EXPIRED');
    expect((await get('/devices', bearer(tok))).json().error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects claims with an invalid amr or missing tenant', async () => {
    expect((await get('/auth/me', bearer(forgeJwt(claimsFor(t, { amr: 'sso' }))))).statusCode).toBe(
      401,
    );
    expect(
      (await get('/auth/me', bearer(forgeJwt(claimsFor(t, { tid: undefined }))))).statusCode,
    ).toBe(401);
  });

  it('a token for a user that no longer exists is rejected on /me', async () => {
    const tok = forgeJwt(claimsFor(t, { sub: '0198aaaa-0000-7000-8000-000000000000' }));
    expect((await get('/auth/me', bearer(tok))).statusCode).toBe(401);
  });
});

describe('role and amr guards on device admin routes', () => {
  it('a PIN JWT (amr=pin) is rejected on every back-office route', async () => {
    const pin = await inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dev.deviceToken),
      payload: { userId: t.cashierId, pin: t.cashierPin },
    });
    expect(pin.json().user.amr).toBe('pin');
    // even an owner-role PIN token (forged claims, valid signature)
    const ownerPin = forgeJwt(claimsFor(t, { amr: 'pin', did: dev.device.id }));
    for (const tok of [pin.json().accessToken as string, ownerPin]) {
      const reqs = [
        { method: 'GET', url: `${api}/devices` },
        { method: 'POST', url: `${api}/devices`, payload: { name: 'x', type: 'pos' } },
        { method: 'POST', url: `${api}/devices/${dev.device.id}/revoke` },
      ] as const;
      for (const r of reqs) {
        const res = await inject({ ...r, headers: bearer(tok) });
        expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
        expect(res.json().error.code).toBe('FORBIDDEN');
      }
    }
  });

  it.each(['cashier', 'kitchen', 'manager'])(
    'role %s is 403 on device admin routes',
    async (role) => {
      const tok = forgeJwt(claimsFor(t, { role }));
      expect((await get('/devices', bearer(tok))).statusCode).toBe(403);
      expect(
        (
          await inject({
            method: 'POST',
            url: `${api}/devices`,
            headers: bearer(tok),
            payload: { name: 'x', type: 'pos' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await inject({
            method: 'POST',
            url: `${api}/devices/${dev.device.id}/revoke`,
            headers: bearer(tok),
          })
        ).statusCode,
      ).toBe(403);
      // revoke attempt must not have worked
      expect((await get('/device/me', bearer(dev.deviceToken))).statusCode).toBe(200);
    },
  );

  it('admin role is allowed', async () => {
    expect(
      (await get('/devices', bearer(forgeJwt(claimsFor(t, { role: 'admin' }))))).statusCode,
    ).toBe(200);
  });

  it('device tokens are not user sessions and user JWTs are not device sessions', async () => {
    expect((await get('/auth/me', bearer(dev.deviceToken))).statusCode).toBe(403);
    expect((await get('/device/staff', bearer(tokenOwner))).statusCode).toBe(403);
    expect(
      (
        await inject({
          method: 'POST',
          url: `${api}/auth/pin-login`,
          headers: bearer(tokenOwner),
          payload: { userId: t.cashierId, pin: t.cashierPin },
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe('credentials and user state', () => {
  it('wrong password and unknown email return the same 401 INVALID_CREDENTIALS', async () => {
    const wrong = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: t.ownerEmail, password: 'Wrong-pass-1' },
    });
    const unknown = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: 'nobody@test.local', password: 'Wrong-pass-1' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().error.message).toBe(unknown.json().error.message);
  });

  it('login email is case-insensitive', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: t.ownerEmail.toUpperCase(), password: t.ownerPassword },
    });
    expect(res.statusCode).toBe(200);
  });

  it('wrong PIN, bad PIN format and unknown user', async () => {
    const post = (payload: unknown) =>
      inject({
        method: 'POST',
        url: `${api}/auth/pin-login`,
        headers: bearer(dev.deviceToken),
        payload: payload as object,
      });
    expect((await post({ userId: t.cashierId, pin: '0000' })).json().error.code).toBe(
      'INVALID_CREDENTIALS',
    );
    expect((await post({ userId: t.cashierId, pin: 'abcd' })).statusCode).toBe(400);
    expect((await post({ userId: 'nope', pin: '1234' })).statusCode).toBe(400);
    expect(
      (await post({ userId: '0198aaaa-0000-7000-8000-000000000000', pin: '1234' })).statusCode,
    ).toBe(401);
  });

  it('a user without a PIN cannot pin-login (owner has only a password)', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dev.deviceToken),
      payload: { userId: t.ownerId, pin: '1234' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('an inactive user cannot log in, pin-login, use /me or refresh', async () => {
    const t2 = await createTestTenant(ctx.db, 'Inactive');
    const tok = (await loginOwner(ctx.app, t2)).token;
    const d = (await registerDevice(ctx.app, tok)).body;
    const loginRes = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: t2.ownerEmail, password: t2.ownerPassword },
    });
    const rt = cookieOf(loginRes)!.value;
    await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, t2.ownerId));
    await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, t2.cashierId));
    expect(
      (
        await inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: t2.ownerEmail, password: t2.ownerPassword },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await inject({
          method: 'POST',
          url: `${api}/auth/pin-login`,
          headers: bearer(d.deviceToken),
          payload: { userId: t2.cashierId, pin: t2.cashierPin },
        })
      ).statusCode,
    ).toBe(401);
    expect((await get('/auth/me', bearer(tok))).statusCode).toBe(401);
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt } }))
        .statusCode,
    ).toBe(401);
    const staff = (await get('/device/staff', bearer(d.deviceToken))).json().items as {
      id: string;
    }[];
    expect(staff.map((s) => s.id)).not.toContain(t2.cashierId);
  });

  it('a soft-deleted user cannot log in, pin-login or refresh', async () => {
    const t2 = await createTestTenant(ctx.db, 'Deleted');
    const tok = (await loginOwner(ctx.app, t2)).token;
    const d = (await registerDevice(ctx.app, tok)).body;
    const loginRes = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: t2.ownerEmail, password: t2.ownerPassword },
    });
    const rt = cookieOf(loginRes)!.value;
    await ctx.db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, t2.ownerId));
    await ctx.db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, t2.cashierId));
    expect(
      (
        await inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: t2.ownerEmail, password: t2.ownerPassword },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await inject({
          method: 'POST',
          url: `${api}/auth/pin-login`,
          headers: bearer(d.deviceToken),
          payload: { userId: t2.cashierId, pin: t2.cashierPin },
        })
      ).statusCode,
    ).toBe(401);
    expect((await get('/auth/me', bearer(tok))).statusCode).toBe(401);
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt } }))
        .statusCode,
    ).toBe(401);
  });
});

describe('refresh tokens', () => {
  it('refresh without a cookie is 401', async () => {
    const res = await inject({ method: 'POST', url: `${api}/auth/refresh` });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('refresh with a random cookie is 401', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: 'x'.repeat(43) },
    });
    expect(res.statusCode).toBe(401);
  });

  it('a successful refresh returns a usable access token with the same identity', async () => {
    const { res } = await loginOwner(ctx.app, t);
    const r = await inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: cookieOf(res)!.value },
    });
    expect(r.statusCode).toBe(200);
    const me = await get('/auth/me', bearer(r.json().accessToken));
    expect(me.json().id).toBe(t.ownerId);
  });

  it('reuse of a rotated cookie revokes the family: the sibling (newest) token stops working too', async () => {
    const { res } = await loginOwner(ctx.app, t);
    const rt1 = cookieOf(res)!.value;
    const r1 = await inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt1 },
    });
    const rt2 = cookieOf(r1)!.value;
    const r2 = await inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt2 },
    });
    const rt3 = cookieOf(r2)!.value;
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt1 } }))
        .statusCode,
    ).toBe(401);
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt3 } }))
        .statusCode,
    ).toBe(401);
  });

  it('a different login session (other family) is not affected by reuse in the first', async () => {
    const s1 = cookieOf((await loginOwner(ctx.app, t)).res)!.value;
    const s2 = cookieOf((await loginOwner(ctx.app, t)).res)!.value;
    const r = await inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: s1 },
    });
    expect(r.statusCode).toBe(200);
    await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: s1 } }); // reuse -> family 1 dies
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: s2 } }))
        .statusCode,
    ).toBe(200);
  });

  it('after logout the cookie no longer refreshes, even the rotated sibling', async () => {
    const { res } = await loginOwner(ctx.app, t);
    const rt1 = cookieOf(res)!.value;
    const r1 = await inject({
      method: 'POST',
      url: `${api}/auth/refresh`,
      cookies: { diyaf_rt: rt1 },
    });
    const rt2 = cookieOf(r1)!.value;
    const out = await inject({
      method: 'POST',
      url: `${api}/auth/logout`,
      cookies: { diyaf_rt: rt2 },
    });
    expect(out.statusCode).toBe(204);
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt2 } }))
        .statusCode,
    ).toBe(401);
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt1 } }))
        .statusCode,
    ).toBe(401);
  });

  it('logout without a cookie is idempotent 204', async () => {
    expect((await inject({ method: 'POST', url: `${api}/auth/logout` })).statusCode).toBe(204);
  });

  it('an expired refresh token is rejected', async () => {
    const { res } = await loginOwner(ctx.app, t);
    const rt = cookieOf(res)!.value;
    const { refreshTokens } = await import('../src/db/schema');
    const { sha256Hex } = await import('../src/lib/tokens');
    await ctx.db
      .update(refreshTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(refreshTokens.tokenHash, sha256Hex(rt)));
    expect(
      (await inject({ method: 'POST', url: `${api}/auth/refresh`, cookies: { diyaf_rt: rt } }))
        .statusCode,
    ).toBe(401);
  });
});

describe('device tokens', () => {
  it('a random dvt_ token is 401 on every device route', async () => {
    const tok = 'dvt_' + 'A'.repeat(43);
    for (const [method, url] of [
      ['GET', '/device/me'],
      ['GET', '/device/staff'],
      ['POST', '/auth/pin-login'],
    ] as const) {
      const res = await inject({
        method,
        url: `${api}${url}`,
        headers: bearer(tok),
        payload: method === 'POST' ? { userId: t.cashierId, pin: t.cashierPin } : undefined,
      });
      expect(res.statusCode, url).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('a revoked device token is rejected on device/me, device/staff and pin-login', async () => {
    const d = (await registerDevice(ctx.app, tokenOwner, 'pos', 'To revoke')).body;
    expect((await get('/device/me', bearer(d.deviceToken))).statusCode).toBe(200);
    const rev = await inject({
      method: 'POST',
      url: `${api}/devices/${d.device.id}/revoke`,
      headers: bearer(tokenOwner),
    });
    expect(rev.statusCode).toBe(200);
    for (const [method, url] of [
      ['GET', '/device/me'],
      ['GET', '/device/staff'],
      ['POST', '/auth/pin-login'],
    ] as const) {
      const res = await inject({
        method,
        url: `${api}${url}`,
        headers: bearer(d.deviceToken),
        payload: method === 'POST' ? { userId: t.cashierId, pin: t.cashierPin } : undefined,
      });
      expect(res.statusCode, url).toBe(401);
      expect(res.json().error.code).toBe('DEVICE_REVOKED');
    }
  });

  it('revoke is idempotent', async () => {
    const d = (await registerDevice(ctx.app, tokenOwner, 'kds', 'Twice')).body;
    const r1 = await inject({
      method: 'POST',
      url: `${api}/devices/${d.device.id}/revoke`,
      headers: bearer(tokenOwner),
    });
    const r2 = await inject({
      method: 'POST',
      url: `${api}/devices/${d.device.id}/revoke`,
      headers: bearer(tokenOwner),
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().revokedAt).toBe(r1.json().revokedAt);
  });
});

describe('rate limits', () => {
  it('pin-login is limited per device (429 RATE_LIMITED), and another device is unaffected', async () => {
    const limited = await createTestApp({ login: 100, pin: 3 });
    try {
      const t2 = await createTestTenant(limited.db, 'RL');
      const tok = (await loginOwner(limited.app, t2)).token;
      const d1 = (await registerDevice(limited.app, tok, 'pos', 'one')).body;
      const d2 = (await registerDevice(limited.app, tok, 'pos', 'two')).body;
      const attempt = (dt: string) =>
        limited.app.inject({
          method: 'POST',
          url: `${api}/auth/pin-login`,
          headers: bearer(dt),
          payload: { userId: t2.cashierId, pin: '9999' },
        });
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await attempt(d1.deviceToken)).statusCode);
      expect(codes).toEqual([401, 401, 401, 429, 429]);
      // while locked, even the right PIN is refused
      const right = await limited.app.inject({
        method: 'POST',
        url: `${api}/auth/pin-login`,
        headers: bearer(d1.deviceToken),
        payload: { userId: t2.cashierId, pin: t2.cashierPin },
      });
      expect(right.statusCode).toBe(429);
      expect((await attempt(d2.deviceToken)).statusCode).toBe(401);
    } finally {
      await limited.close();
    }
  });
});
