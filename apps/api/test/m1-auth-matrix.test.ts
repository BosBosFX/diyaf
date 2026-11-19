import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bearer,
  claimsFor,
  createTestApp,
  createTestTenant,
  forgeJwt,
  loginOwner,
  registerDevice,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { JPEG, api, multipartFile } from './m1-helpers';

/** M1.5a: every back-office route admits owner|admin password sessions only (§3.3.1 rule 10). */

let ctx: TestCtx;
let t: TestTenant;
let tokens: Record<string, string | undefined>;

const ID = '01900000-0000-7000-8000-000000000001';
const routes: [string, string][] = [
  ['GET', '/settings'],
  ['PATCH', '/settings'],
  ['GET', '/stations'],
  ['POST', '/stations'],
  ['GET', `/stations/${ID}`],
  ['PATCH', `/stations/${ID}`],
  ['DELETE', `/stations/${ID}`],
  ['GET', '/categories'],
  ['POST', '/categories'],
  ['GET', `/categories/${ID}`],
  ['PATCH', `/categories/${ID}`],
  ['DELETE', `/categories/${ID}`],
  ['GET', '/items'],
  ['POST', '/items'],
  ['GET', `/items/${ID}`],
  ['PATCH', `/items/${ID}`],
  ['DELETE', `/items/${ID}`],
  ['PUT', `/items/${ID}/modifier-groups`],
  ['GET', '/modifier-groups'],
  ['POST', '/modifier-groups'],
  ['GET', `/modifier-groups/${ID}`],
  ['PATCH', `/modifier-groups/${ID}`],
  ['DELETE', `/modifier-groups/${ID}`],
  ['GET', `/modifier-groups/${ID}/modifiers`],
  ['POST', `/modifier-groups/${ID}/modifiers`],
  ['PATCH', `/modifiers/${ID}`],
  ['DELETE', `/modifiers/${ID}`],
  ['GET', '/areas'],
  ['POST', '/areas'],
  ['GET', `/areas/${ID}`],
  ['PATCH', `/areas/${ID}`],
  ['DELETE', `/areas/${ID}`],
  ['GET', '/tables'],
  ['POST', '/tables'],
  ['GET', `/tables/${ID}`],
  ['PATCH', `/tables/${ID}`],
  ['DELETE', `/tables/${ID}`],
  ['GET', '/users'],
  ['POST', '/users'],
  ['GET', `/users/${ID}`],
  ['PATCH', `/users/${ID}`],
  ['DELETE', `/users/${ID}`],
  ['POST', '/uploads'],
];

beforeAll(async () => {
  ctx = await createTestApp();
  t = await createTestTenant(ctx.db, 'M');
  const owner = (await loginOwner(ctx.app, t)).token;
  const dev = await registerDevice(ctx.app, owner, 'pos');
  const pwd = (role: string, extra: Record<string, unknown> = {}) =>
    forgeJwt(claimsFor(t, { role, sub: t.ownerId, ...extra }));
  tokens = {
    none: undefined,
    'pin owner': forgeJwt(claimsFor(t, { role: 'owner', amr: 'pin', did: dev.body.device.id })),
    'pin admin': forgeJwt(claimsFor(t, { role: 'admin', amr: 'pin', did: dev.body.device.id })),
    cashier: pwd('cashier'),
    kitchen: pwd('kitchen'),
    manager: pwd('manager'),
    device: dev.body.deviceToken,
    garbage: 'not.a.jwt',
  };
});
afterAll(async () => {
  await ctx.close();
});

const call = (method: string, url: string, token?: string) => {
  const headers: Record<string, string> = token ? { ...bearer(token) } : {};
  let payload: Buffer | undefined;
  if (url === '/uploads') {
    const m = multipartFile(JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
    headers['content-type'] = m.contentType;
    payload = m.payload;
  }
  return ctx.app.inject({
    method: method as 'GET',
    url: `${api}${url}`,
    headers,
    ...(payload ? { payload } : {}),
  });
};

describe('back-office auth matrix', () => {
  const expected: Record<string, number> = {
    none: 401,
    garbage: 401,
    'pin owner': 403,
    'pin admin': 403,
    cashier: 403,
    kitchen: 403,
    manager: 403,
    device: 403,
  };
  for (const [who, status] of Object.entries(expected)) {
    it.each(routes)(`${who} -> ${status}: %s %s`, async (method, url) => {
      const res = await call(method, url, tokens[who]);
      expect(res.statusCode, res.body).toBe(status);
      expect(res.body).not.toMatch(/"items"|passwordHash|pinHash/);
    });
  }

  it('control: an admin password session passes the guard on every route', async () => {
    const admin = forgeJwt(claimsFor(t, { role: 'admin' }));
    for (const [method, url] of routes) {
      const res = await call(method, url, admin);
      expect([401, 403], `${method} ${url} -> ${res.statusCode}`).not.toContain(res.statusCode);
    }
  });

  it('control: owner password session passes', async () => {
    const owner = (await loginOwner(ctx.app, t)).token;
    for (const url of [
      '/settings',
      '/stations',
      '/categories',
      '/items',
      '/modifier-groups',
      '/areas',
      '/tables',
      '/users',
    ]) {
      expect((await call('GET', url, owner)).statusCode, url).toBe(200);
    }
  });
});
