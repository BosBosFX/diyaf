/* eslint-disable @typescript-eslint/no-explicit-any */
import { newId } from '@diyaf/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema';
import { hashPassword } from '../src/lib/passwords';
import {
  bearer,
  createTestApp,
  createTestTenant,
  loginOwner,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { api, client, errOf, json, type Client } from './m1-helpers';

/**
 * M13 §19.10: the branch-scope isolation matrix (synthetic tenant with two branches). Real sales
 * data (orders, invoices, shifts, reports, dashboard) is covered in m13-seed.test.ts.
 * Actors: owner (tenant-wide), tenant-wide admin, branch-bound admin of B1, branch-bound manager
 * of B1, tenant-wide manager.
 */
let ctx: TestCtx;
let t: TestTenant;
let other: TestTenant;
let B1: string;
let B2: string;
let owner: Client;
let twAdmin: Client;
let bbAdmin: Client;
let bbManager: Client;
let twManager: Client;
let bbAdminId: string;

// Data per branch
let area1: any, area2: any, table1: any, table2: any;
let dev1: any, dev2: any;
let user2: any;
let exp1: any, exp2: any;
let station: any, category: any, item: any, group: any, modifier: any;

async function addUser(role: 'admin' | 'manager', branchId: string | null, label: string) {
  const id = newId();
  const email = `${label}-${id.slice(-8)}@test.local`;
  const password = 'Passw0rd!test';
  await ctx.db.insert(users).values({
    id,
    tenantId: t.tenantId,
    changeSeq: 0,
    branchId,
    nameAr: label,
    nameEn: label,
    email,
    passwordHash: await hashPassword(password),
    role,
  });
  const res = await ctx.app.inject({
    method: 'POST',
    url: `${api}/auth/login`,
    payload: { email, password },
  });
  expect(res.statusCode, res.body).toBe(200);
  return { id, c: client(ctx.app, json(res).accessToken as string) };
}

beforeAll(async () => {
  ctx = await createTestApp();
  t = await createTestTenant(ctx.db, 'scope');
  other = await createTestTenant(ctx.db, 'other');
  B1 = t.branchId;
  owner = client(ctx.app, (await loginOwner(ctx.app, t)).token);

  const b2 = await owner.post('/branches', { nameAr: 'فرع ٢', nameEn: 'Second' });
  expect(b2.statusCode, b2.body).toBe(201);
  B2 = json(b2).id;

  twAdmin = (await addUser('admin', null, 'twadmin')).c;
  const bb = await addUser('admin', B1, 'bbadmin');
  bbAdmin = bb.c;
  bbAdminId = bb.id;
  bbManager = (await addUser('manager', B1, 'bbmanager')).c;
  twManager = (await addUser('manager', null, 'twmanager')).c;

  // Tenant-level data
  station = json(await owner.post('/stations', { nameAr: 'م', nameEn: 'St' }));
  category = json(await owner.post('/categories', { nameAr: 'ف', nameEn: 'Cat' }));
  item = json(
    await owner.post('/items', {
      categoryId: category.id,
      nameAr: 'ص',
      nameEn: 'Item',
      price: 1500,
    }),
  );
  group = json(
    await owner.post('/modifier-groups', {
      nameAr: 'م',
      nameEn: 'G',
      selection: 'multi',
      minSelect: 0,
      maxSelect: 2,
    }),
  );
  modifier = json(
    await owner.post(`/modifier-groups/${group.id}/modifiers`, { nameAr: 'ز', nameEn: 'Extra' }),
  );

  // Per-branch data
  area1 = json(await owner.post('/areas', { nameAr: 'أ١', nameEn: 'A1', branchId: B1 }));
  area2 = json(await owner.post('/areas', { nameAr: 'أ٢', nameEn: 'A2', branchId: B2 }));
  table1 = json(await owner.post('/tables', { areaId: area1.id, name: 'T1' }));
  table2 = json(await owner.post('/tables', { areaId: area2.id, name: 'T2' }));
  dev1 = json(await owner.post('/devices', { name: 'D1', type: 'pos', branchId: B1 }));
  dev2 = json(await owner.post('/devices', { name: 'D2', type: 'pos', branchId: B2 }));
  user2 = json(
    await owner.post('/users', {
      nameAr: 'ك٢',
      nameEn: 'Cashier2',
      role: 'cashier',
      pin: '1234',
      branchId: B2,
    }),
  );
  const accts = json(await owner.get('/accounts?expenseCategory=true')).items;
  const acc = accts[0].id as string;
  const mkExp = async (branchId: string) =>
    json(
      await owner.post('/expenses', {
        branchId,
        expenseDate: '2026-11-01',
        accountId: acc,
        description: 'x',
        total: 11500,
        vatIncluded: true,
        paidFrom: 'cash',
      }),
    );
  exp1 = await mkExp(B1);
  exp2 = await mkExp(B2);
});

afterAll(async () => {
  await ctx.close();
});

const ids = (res: { json: () => any }, key = 'items') =>
  (res.json()[key] as any[]).map((r) => r.id);

describe('lists: branch-bound actors', () => {
  const lists: [string, (b?: string) => string][] = [
    ['areas', (b) => `/areas${b ? `?branchId=${b}` : ''}`],
    ['tables', (b) => `/tables${b ? `?branchId=${b}` : ''}`],
    ['users', (b) => `/users${b ? `?branchId=${b}` : ''}`],
    ['devices', (b) => `/devices${b ? `?branchId=${b}` : ''}`],
    ['expenses', (b) => `/expenses${b ? `?branchId=${b}` : ''}`],
    ['orders', (b) => `/orders${b ? `?branchId=${b}` : ''}`],
    ['invoices', (b) => `/invoices${b ? `?branchId=${b}` : ''}`],
    ['shifts', (b) => `/shifts${b ? `?branchId=${b}` : ''}`],
    ['settings', (b) => `/settings${b ? `?branchId=${b}` : ''}`],
    ['menu-availability', (b) => `/menu-availability${b ? `?branchId=${b}` : ''}`],
    ['dashboard', (b) => `/dashboard/summary${b ? `?branchId=${b}` : ''}`],
    [
      'sales-summary',
      (b) => `/reports/sales-summary?from=2026-11-01&to=2026-11-02${b ? `&branchId=${b}` : ''}`,
    ],
    [
      'trial-balance',
      (b) => `/reports/trial-balance?from=2026-11-01&to=2026-11-02${b ? `&branchId=${b}` : ''}`,
    ],
  ];

  for (const [name, url] of lists) {
    it(`${name}: another branch or a random uuid -> 403 branch_scope`, async () => {
      for (const b of [B2, newId()]) {
        const res = await bbAdmin.get(url(b));
        expect(res.statusCode, `${name} ${b}: ${res.body}`).toBe(403);
        expect(errOf(res).details).toEqual({ reason: 'branch_scope' });
      }
    });
    it(`${name}: own branch explicit or absent -> 200`, async () => {
      expect((await bbAdmin.get(url())).statusCode).toBe(200);
      expect((await bbAdmin.get(url(B1))).statusCode).toBe(200);
    });
  }

  it('areas/tables/users/devices/expenses contain only B1 rows', async () => {
    expect(ids(await bbAdmin.get('/areas'))).toEqual([area1.id]);
    expect(ids(await bbAdmin.get('/tables'))).toEqual([table1.id]);
    expect(ids(await bbAdmin.get('/devices'))).toEqual([dev1.device.id]);
    expect(ids(await bbAdmin.get('/expenses'))).toEqual([exp1.id]);
    const us = ids(await bbAdmin.get('/users'));
    expect(us).toContain(t.cashierId);
    expect(us).not.toContain(user2.id);
    expect(us).not.toContain(t.ownerId); // tenant-wide users are never shown to a branch-bound actor
  });

  it('manager: expenses/dashboard/reports are branch-bound too', async () => {
    expect(ids(await bbManager.get('/expenses'))).toEqual([exp1.id]);
    expect((await bbManager.get(`/expenses?branchId=${B2}`)).statusCode).toBe(403);
    expect((await bbManager.get(`/dashboard/summary?branchId=${B2}`)).statusCode).toBe(403);
    const d = json(await bbManager.get('/dashboard/summary'));
    expect(d.branchId).toBe(B1);
    expect(d.byBranch).toBeUndefined();
  });

  it('branches list shows only its own row', async () => {
    expect(ids(await bbAdmin.get('/branches'))).toEqual([B1]);
    expect(ids(await bbManager.get('/branches'))).toEqual([B1]);
    expect(ids(await owner.get('/branches'))).toEqual([B1, B2]);
  });

  it('reports/meta is locked to the branch', async () => {
    const m = json(await bbAdmin.get('/reports/meta'));
    expect(m.lockedBranchId).toBe(B1);
    expect(m.canSelectAll).toBe(false);
    expect(m.branches.map((b: any) => b.id)).toEqual([B1]);
  });
});

describe('lists: tenant-wide actors', () => {
  it('devices/users/expenses show every branch when branchId is absent', async () => {
    for (const c of [owner, twAdmin]) {
      expect(ids(await c.get('/devices')).sort()).toEqual([dev1.device.id, dev2.device.id].sort());
      expect(ids(await c.get('/expenses')).sort()).toEqual([exp1.id, exp2.id].sort());
      const us = ids(await c.get('/users'));
      expect(us).toContain(t.cashierId);
      expect(us).toContain(user2.id);
      expect(us).toContain(t.ownerId);
    }
    expect(ids(await twManager.get('/expenses')).sort()).toEqual([exp1.id, exp2.id].sort());
  });

  it('branchId narrows: users given a branch are only that branch bound users', async () => {
    const us = ids(await owner.get(`/users?branchId=${B2}`));
    expect(us).toEqual([user2.id]);
    expect(ids(await owner.get(`/devices?branchId=${B2}`))).toEqual([dev2.device.id]);
    expect(ids(await owner.get(`/expenses?branchId=${B1}`))).toEqual([exp1.id]);
  });

  it('areas/tables/settings/menu-availability use the default branch (B1) when absent', async () => {
    expect(ids(await owner.get('/areas'))).toEqual([area1.id]);
    expect(ids(await owner.get('/tables'))).toEqual([table1.id]);
    expect(ids(await owner.get(`/areas?branchId=${B2}`))).toEqual([area2.id]);
    expect(json(await owner.get('/settings')).branch.id).toBe(B1);
    expect(json(await owner.get(`/settings?branchId=${B2}`)).branch.id).toBe(B2);
    expect(json(await owner.get('/menu-availability')).branchId).toBe(B1);
  });

  it('consolidated dashboard has byBranch (one row per branch), a branch filter drops it', async () => {
    const all = json(await owner.get('/dashboard/summary'));
    expect(all.branchId).toBeNull();
    expect(all.byBranch.map((r: any) => r.id)).toEqual([B1, B2]);
    expect(json(await owner.get(`/dashboard/summary?branchId=${B2}`)).byBranch).toBeUndefined();
  });

  it("another tenant's branch id -> 404 (never a leak, never 403)", async () => {
    for (const url of [
      `/areas?branchId=${other.branchId}`,
      `/tables?branchId=${other.branchId}`,
      `/devices?branchId=${other.branchId}`,
      `/users?branchId=${other.branchId}`,
      `/expenses?branchId=${other.branchId}`,
      `/orders?branchId=${other.branchId}`,
      `/invoices?branchId=${other.branchId}`,
      `/shifts?branchId=${other.branchId}`,
      `/settings?branchId=${other.branchId}`,
      `/menu-availability?branchId=${other.branchId}`,
      `/dashboard/summary?branchId=${other.branchId}`,
      `/reports/sales-summary?from=2026-11-01&to=2026-11-02&branchId=${other.branchId}`,
    ]) {
      const res = await owner.get(url);
      expect(res.statusCode, url).toBe(404);
    }
    expect((await owner.get(`/branches/${other.branchId}`)).statusCode).toBe(404);
  });
});

describe('records of another branch: 404 by id for a branch-bound actor', () => {
  it('GET by id', async () => {
    for (const url of [
      `/areas/${area2.id}`,
      `/tables/${table2.id}`,
      `/users/${user2.id}`,
      `/users/${t.ownerId}`,
      `/expenses/${exp2.id}`,
      `/branches/${B2}`,
      `/orders/${newId()}`,
      `/invoices/${newId()}`,
      `/shifts/${newId()}`,
    ]) {
      expect((await bbAdmin.get(url)).statusCode, url).toBe(404);
    }
    // the same ids work for a tenant-wide actor and for the own branch
    expect((await owner.get(`/areas/${area2.id}`)).statusCode).toBe(200);
    expect((await bbAdmin.get(`/areas/${area1.id}`)).statusCode).toBe(200);
    expect((await bbAdmin.get(`/branches/${B1}`)).statusCode).toBe(200);
  });

  it('PATCH / DELETE / revoke', async () => {
    expect(
      (await bbAdmin.patch(`/areas/${area2.id}`, { nameAr: 'س', version: area2.version }))
        .statusCode,
    ).toBe(404);
    expect((await bbAdmin.del(`/areas/${area2.id}`)).statusCode).toBe(404);
    expect(
      (await bbAdmin.patch(`/tables/${table2.id}`, { name: 'Z', version: table2.version }))
        .statusCode,
    ).toBe(404);
    expect((await bbAdmin.del(`/tables/${table2.id}`)).statusCode).toBe(404);
    expect(
      (await bbAdmin.patch(`/users/${user2.id}`, { nameAr: 'س', version: user2.version }))
        .statusCode,
    ).toBe(404);
    expect((await bbAdmin.del(`/users/${user2.id}`)).statusCode).toBe(404);
    expect((await bbAdmin.post(`/devices/${dev2.device.id}/revoke`)).statusCode).toBe(404);
    expect((await bbAdmin.del(`/expenses/${exp2.id}`)).statusCode).toBe(404);
    expect((await bbAdmin.patch(`/branches/${B2}`, { nameAr: 'س', version: 1 })).statusCode).toBe(
      404,
    );
    // nothing changed
    expect(json(await owner.get(`/areas/${area2.id}`)).version).toBe(area2.version);
    expect(json(await owner.get(`/devices?branchId=${B2}`)).items[0].revokedAt).toBeNull();
  });

  it('POST /tables with an area of another branch -> 404', async () => {
    const res = await bbAdmin.post('/tables', { areaId: area2.id, name: 'Zed' });
    expect(res.statusCode).toBe(404);
  });
});

describe('writes naming another branch -> 403 branch_scope', () => {
  it('POST /areas, /devices, /users, /expenses, PUT /menu-availability', async () => {
    const acc = json(await owner.get('/accounts?expenseCategory=true')).items[0].id;
    const cases: [string, Promise<{ statusCode: number; body: string; json: () => any }>][] = [
      ['areas', bbAdmin.post('/areas', { nameAr: 'س', nameEn: 'S', branchId: B2 })],
      ['devices', bbAdmin.post('/devices', { name: 'X', type: 'pos', branchId: B2 })],
      [
        'users',
        bbAdmin.post('/users', {
          nameAr: 'س',
          nameEn: 'S',
          role: 'cashier',
          pin: '1234',
          branchId: B2,
        }),
      ],
      [
        'users null',
        bbAdmin.post('/users', {
          nameAr: 'س',
          nameEn: 'S',
          role: 'cashier',
          pin: '1234',
          branchId: null,
        }),
      ],
      [
        'expenses',
        bbManager.post('/expenses', {
          branchId: B2,
          expenseDate: '2026-11-01',
          accountId: acc,
          description: 'x',
          total: 1000,
          vatIncluded: false,
          paidFrom: 'cash',
        }),
      ],
      [
        'availability',
        bbAdmin.put(`/menu-availability?branchId=${B2}`, {
          changes: [{ itemId: item.id, isAvailable: false }],
        }),
      ],
    ];
    for (const [name, p] of cases) {
      const res = await p;
      expect(res.statusCode, `${name}: ${res.body}`).toBe(403);
      expect(errOf(res as never).details).toEqual({ reason: 'branch_scope' });
    }
    expect(ids(await owner.get(`/areas?branchId=${B2}`))).toEqual([area2.id]);
  });

  it('moving a user to another branch or to tenant-wide -> 403', async () => {
    const mine = json(
      await bbAdmin.post('/users', {
        nameAr: 'ك',
        nameEn: 'Mine',
        role: 'cashier',
        pin: '1234',
      }),
    );
    expect(mine.branchId).toBe(B1);
    for (const branchId of [B2, null]) {
      const res = await bbAdmin.patch(`/users/${mine.id}`, { branchId, version: mine.version });
      expect(res.statusCode).toBe(403);
      expect(errOf(res).details).toEqual({ reason: 'branch_scope' });
    }
  });

  it('own-branch writes work (area, device, expense, availability)', async () => {
    expect((await bbAdmin.post('/areas', { nameAr: 'ج', nameEn: 'Mine' })).statusCode).toBe(201);
    expect((await bbAdmin.post('/devices', { name: 'Mine', type: 'kds' })).statusCode).toBe(201);
    const put = await bbAdmin.put('/menu-availability', {
      changes: [{ itemId: item.id, isAvailable: false }],
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(json(put).branchId).toBe(B1);
    // B2 is not affected
    expect(json(await owner.get(`/menu-availability?branchId=${B2}`)).unavailableItemIds).toEqual(
      [],
    );
  });
});

describe('tenant-level writes by a branch-bound admin -> 403 tenant_scope', () => {
  const gw = (c: Client, method: 'post' | 'patch' | 'put' | 'del', url: string, body?: unknown) =>
    method === 'del'
      ? c.del(url)
      : method === 'post'
        ? c.post(url, body)
        : c[method](url, body ?? {});

  it('every write route of stations, categories, items, links, modifiers, uploads, branches', async () => {
    const routes: ['post' | 'patch' | 'put' | 'del', string, unknown?][] = [
      ['post', '/stations', { nameAr: 'م', nameEn: 'S' }],
      ['patch', `/stations/${station.id}`, { nameAr: 'م', version: station.version }],
      ['del', `/stations/${station.id}`],
      ['post', '/categories', { nameAr: 'ف', nameEn: 'C' }],
      ['patch', `/categories/${category.id}`, { nameAr: 'ف', version: category.version }],
      ['del', `/categories/${category.id}`],
      ['post', '/items', { categoryId: category.id, nameAr: 'ص', nameEn: 'I', price: 100 }],
      ['patch', `/items/${item.id}`, { nameAr: 'ص', version: item.version }],
      ['del', `/items/${item.id}`],
      ['put', `/items/${item.id}/modifier-groups`, { groups: [] }],
      ['post', '/modifier-groups', { nameAr: 'م', nameEn: 'G', selection: 'multi' }],
      ['patch', `/modifier-groups/${group.id}`, { nameAr: 'م', version: group.version }],
      ['del', `/modifier-groups/${group.id}`],
      ['post', `/modifier-groups/${group.id}/modifiers`, { nameAr: 'ز', nameEn: 'E' }],
      ['patch', `/modifiers/${modifier.id}`, { nameAr: 'ز', version: modifier.version }],
      ['del', `/modifiers/${modifier.id}`],
      ['post', '/uploads'],
      ['post', '/branches', { nameAr: 'ف', nameEn: 'B' }],
      ['patch', `/branches/${B1}`, { isActive: false, version: 1 }],
      ['patch', `/branches/${B2}`, { isActive: false, version: 1 }],
    ];
    for (const [method, url, body] of routes) {
      const res = await gw(bbAdmin, method, url, body);
      expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(403);
      expect(errOf(res).details, `${method} ${url}`).toEqual({ reason: 'tenant_scope' });
    }
    // nothing changed
    expect(json(await owner.get(`/items/${item.id}`)).version).toBe(item.version);
    expect(json(await owner.get(`/branches/${B1}`)).isActive).toBe(true);
  });

  it('the same resources are readable (200)', async () => {
    for (const url of [
      '/stations',
      `/stations/${station.id}`,
      '/categories',
      `/categories/${category.id}`,
      '/items',
      `/items/${item.id}`,
      '/modifier-groups',
      `/modifier-groups/${group.id}`,
      `/modifier-groups/${group.id}/modifiers`,
      '/accounts',
    ]) {
      expect((await bbAdmin.get(url)).statusCode, url).toBe(200);
    }
  });

  it('PATCH /settings: tenant section -> tenant_settings, own branch section works', async () => {
    const s = json(await bbAdmin.get('/settings'));
    const bad = await bbAdmin.patch('/settings', {
      tenant: { nameAr: 'س', version: s.tenant.version },
    });
    expect(bad.statusCode).toBe(403);
    expect(errOf(bad).details).toEqual({ reason: 'tenant_settings' });
    const ok = await bbAdmin.patch('/settings', {
      branch: { phone: '0122000000', version: s.branch.version },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(json(ok).branch.phone).toBe('0122000000');
    const other = await bbAdmin.patch(`/settings?branchId=${B2}`, {
      branch: { phone: '0500000000', version: 1 },
    });
    expect(other.statusCode).toBe(403);
  });

  it('a branch-bound admin may edit its own branch details but not isActive', async () => {
    const b = json(await bbAdmin.get(`/branches/${B1}`));
    const ok = await bbAdmin.patch(`/branches/${B1}`, { nameAr: 'فرع معدل', version: b.version });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(json(ok).nameAr).toBe('فرع معدل');
    const bad = await bbAdmin.patch(`/branches/${B1}`, {
      isActive: true,
      version: json(ok).version,
    });
    expect(bad.statusCode).toBe(403);
    expect(errOf(bad).details).toEqual({ reason: 'tenant_scope' });
  });

  it('tenant-wide admin may write the menu', async () => {
    const res = await twAdmin.post('/categories', { nameAr: 'فئة', nameEn: 'TW cat' });
    expect(res.statusCode).toBe(201);
  });
});

describe('role guards stay first', () => {
  it('manager: no users/devices/areas/availability/menu writes (403 role, not scope)', async () => {
    for (const c of [bbManager, twManager]) {
      for (const url of [
        '/users',
        '/devices',
        '/areas',
        '/menu-availability',
        '/orders',
        '/shifts',
      ]) {
        expect((await c.get(url)).statusCode, url).toBe(403);
      }
      expect((await c.get('/branches')).statusCode).toBe(200);
      expect((await c.post('/branches', { nameAr: 'ف', nameEn: 'B' })).statusCode).toBe(403);
    }
  });

  it('tenant-wide manager is consolidated on reports screens', async () => {
    expect(json(await twManager.get('/dashboard/summary')).byBranch).toHaveLength(2);
    expect(json(await twManager.get('/reports/meta')).canSelectAll).toBe(true);
  });
});

describe('device pull and open orders stay in the device branch', () => {
  it('a B2 device sees B2 floor only; B2 staff only on B2 devices', async () => {
    const pull = async (token: string) => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `${api}/sync/pull`,
        headers: bearer(token),
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json().entities;
    };
    const e1 = await pull(dev1.deviceToken);
    const e2 = await pull(dev2.deviceToken);
    expect(e1.areas.map((a: any) => a.id)).toContain(area1.id);
    expect(e1.areas.map((a: any) => a.id)).not.toContain(area2.id);
    expect(e2.areas.map((a: any) => a.id)).toEqual([area2.id]);
    expect(e1.users.map((u: any) => u.id)).not.toContain(user2.id);
    expect(e2.users.map((u: any) => u.id)).toContain(user2.id);
    expect(e1.branches.map((b: any) => b.id)).toEqual([B1]);
    expect(e2.branches.map((b: any) => b.id)).toEqual([B2]);
  });

  it('pin-login: B2 cashier on a B1 device -> 401, on a B2 device -> 200', async () => {
    const login = (token: string) =>
      ctx.app.inject({
        method: 'POST',
        url: `${api}/auth/pin-login`,
        headers: bearer(token),
        payload: { userId: user2.id, pin: '1234' },
      });
    expect((await login(dev1.deviceToken)).statusCode).toBe(401);
    expect((await login(dev2.deviceToken)).statusCode).toBe(200);
    // bbAdminId has no PIN: sanity that the id is real
    expect(bbAdminId).toBeTruthy();
  });
});
