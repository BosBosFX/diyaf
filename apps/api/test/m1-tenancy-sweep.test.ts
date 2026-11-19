import { newId } from '@diyaf/shared';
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
import { JPEG, api, client, json, multipartFile, type Client } from './m1-helpers';

/**
 * M1.5a tenancy sweep. Tenant A and B each own one of every M1 resource. B's owner then hits every
 * M1 route with A's ids. Nothing may succeed, nothing of A's may appear in a body, A is unchanged.
 */

interface Set {
  tenant: TestTenant;
  c: Client;
  token: string;
  station: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  category: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  item: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  group: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  modifier: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  area: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  table: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  user: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  uploadUrl: string;
  deviceId: string;
  deviceToken: string;
}

let ctx: TestCtx;
let A: Set;
let B: Set;

async function seedSet(label: string): Promise<Set> {
  const tenant = await createTestTenant(ctx.db, label);
  const { token } = await loginOwner(ctx.app, tenant);
  const c = client(ctx.app, token);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mk = async (res: Promise<any>, what: string) => {
    const r = await res;
    expect(r.statusCode, `${label} ${what}: ${r.body}`).toBeLessThan(300);
    return json(r);
  };
  const station = await mk(
    c.post('/stations', { nameAr: `محطة ${label}`, nameEn: `SECRET-station-${label}` }),
    'station',
  );
  const category = await mk(
    c.post('/categories', { nameAr: `فئة ${label}`, nameEn: `SECRET-cat-${label}` }),
    'category',
  );
  const item = await mk(
    c.post('/items', {
      categoryId: category.id,
      stationId: station.id,
      nameAr: `صنف ${label}`,
      nameEn: `SECRET-item-${label}`,
      price: 1500,
    }),
    'item',
  );
  const group = await mk(
    c.post('/modifier-groups', {
      nameAr: `مجموعة ${label}`,
      nameEn: `SECRET-group-${label}`,
      selection: 'multi',
      minSelect: 0,
      maxSelect: 2,
    }),
    'group',
  );
  const modifier = await mk(
    c.post(`/modifier-groups/${group.id}/modifiers`, {
      nameAr: `إضافة ${label}`,
      nameEn: `SECRET-mod-${label}`,
      priceDelta: 100,
    }),
    'modifier',
  );
  await mk(
    c.put(`/items/${item.id}/modifier-groups`, { groups: [{ groupId: group.id, sortOrder: 0 }] }),
    'link',
  );
  const area = await mk(
    c.post('/areas', { nameAr: `منطقة ${label}`, nameEn: `SECRET-area-${label}` }),
    'area',
  );
  const table = await mk(
    c.post('/tables', { areaId: area.id, name: `SECRET-T-${label}` }),
    'table',
  );
  const user = await mk(
    c.post('/users', {
      nameAr: `كاشير ${label}`,
      nameEn: `SECRET-user-${label}`,
      role: 'cashier',
      pin: '4321',
      branchId: tenant.branchId,
    }),
    'user',
  );
  const m = multipartFile(JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
  const up = await ctx.app.inject({
    method: 'POST',
    url: `${api}/uploads`,
    headers: { ...bearer(token), 'content-type': m.contentType },
    payload: m.payload,
  });
  expect(up.statusCode).toBe(201);
  const dev = await registerDevice(ctx.app, token, 'pos', `Dev ${label}`);
  return {
    tenant,
    c,
    token,
    station,
    category,
    item,
    group,
    modifier,
    area,
    table,
    user,
    uploadUrl: json<{ url: string }>(up).url,
    deviceId: dev.body.device.id,
    deviceToken: dev.body.deviceToken,
  };
}

beforeAll(async () => {
  ctx = await createTestApp();
  A = await seedSet('A');
  B = await seedSet('B');
});
afterAll(async () => {
  await ctx.close();
});

/** Everything that identifies A: ids, tenant/branch ids and the SECRET-A names. */
function aMarkers(): string[] {
  return [
    A.tenant.tenantId,
    A.tenant.branchId,
    A.station.id,
    A.category.id,
    A.item.id,
    A.group.id,
    A.modifier.id,
    A.area.id,
    A.table.id,
    A.user.id,
    A.tenant.ownerId,
    A.tenant.cashierId,
    A.deviceId,
    A.uploadUrl,
    'SECRET-station-A',
    'SECRET-cat-A',
    'SECRET-item-A',
    'SECRET-group-A',
    'SECRET-mod-A',
    'SECRET-area-A',
    'SECRET-T-A',
    'SECRET-user-A',
  ];
}

type Case = {
  name: string;
  run: () => Promise<{ statusCode: number; body: string }>;
  status: number[];
};
const v = (o: { version: number }) => o.version;

const cases: Case[] = [
  // stations
  { name: 'GET /stations/:id', run: () => B.c.get(`/stations/${A.station.id}`), status: [404] },
  {
    name: 'PATCH /stations/:id',
    run: () => B.c.patch(`/stations/${A.station.id}`, { nameEn: 'pwn', version: v(A.station) }),
    status: [404],
  },
  { name: 'DELETE /stations/:id', run: () => B.c.del(`/stations/${A.station.id}`), status: [404] },
  // categories
  {
    name: 'GET /categories/:id',
    run: () => B.c.get(`/categories/${A.category.id}`),
    status: [404],
  },
  {
    name: 'PATCH /categories/:id',
    run: () => B.c.patch(`/categories/${A.category.id}`, { nameEn: 'pwn', version: v(A.category) }),
    status: [404],
  },
  {
    name: 'DELETE /categories/:id',
    run: () => B.c.del(`/categories/${A.category.id}`),
    status: [404],
  },
  {
    name: 'PATCH own category with A upload url',
    run: () =>
      B.c.patch(`/categories/${B.category.id}`, { imageUrl: A.uploadUrl, version: v(B.category) }),
    status: [400],
  },
  {
    name: 'POST /categories with A upload url',
    run: () => B.c.post('/categories', { nameAr: 'x', nameEn: 'x', imageUrl: A.uploadUrl }),
    status: [400],
  },
  // items
  { name: 'GET /items/:id', run: () => B.c.get(`/items/${A.item.id}`), status: [404] },
  {
    name: 'PATCH /items/:id',
    run: () => B.c.patch(`/items/${A.item.id}`, { price: 1, version: v(A.item) }),
    status: [404],
  },
  { name: 'DELETE /items/:id', run: () => B.c.del(`/items/${A.item.id}`), status: [404] },
  {
    name: 'POST /items in A category',
    run: () =>
      B.c.post('/items', { categoryId: A.category.id, nameAr: 'x', nameEn: 'x', price: 100 }),
    status: [404],
  },
  {
    name: 'POST /items with A station',
    run: () =>
      B.c.post('/items', {
        categoryId: B.category.id,
        stationId: A.station.id,
        nameAr: 'x',
        nameEn: 'x',
        price: 100,
      }),
    status: [404],
  },
  {
    name: 'PATCH own item to A category',
    run: () => B.c.patch(`/items/${B.item.id}`, { categoryId: A.category.id, version: v(B.item) }),
    status: [404],
  },
  {
    name: 'PATCH own item to A station',
    run: () => B.c.patch(`/items/${B.item.id}`, { stationId: A.station.id, version: v(B.item) }),
    status: [404],
  },
  {
    name: 'PATCH own item with A upload url',
    run: () => B.c.patch(`/items/${B.item.id}`, { imageUrl: A.uploadUrl, version: v(B.item) }),
    status: [400],
  },
  {
    name: 'PUT /items/:id/modifier-groups on A item',
    run: () => B.c.put(`/items/${A.item.id}/modifier-groups`, { groups: [] }),
    status: [404],
  },
  {
    name: 'PUT own item with A groupIds',
    run: () =>
      B.c.put(`/items/${B.item.id}/modifier-groups`, {
        groups: [{ groupId: A.group.id, sortOrder: 0 }],
      }),
    status: [404],
  },
  {
    name: 'PUT A item with B groupIds',
    run: () =>
      B.c.put(`/items/${A.item.id}/modifier-groups`, {
        groups: [{ groupId: B.group.id, sortOrder: 0 }],
      }),
    status: [404],
  },
  // modifier groups + modifiers
  {
    name: 'GET /modifier-groups/:id',
    run: () => B.c.get(`/modifier-groups/${A.group.id}`),
    status: [404],
  },
  {
    name: 'PATCH /modifier-groups/:id',
    run: () => B.c.patch(`/modifier-groups/${A.group.id}`, { nameEn: 'pwn', version: v(A.group) }),
    status: [404],
  },
  {
    name: 'DELETE /modifier-groups/:id',
    run: () => B.c.del(`/modifier-groups/${A.group.id}`),
    status: [404],
  },
  {
    name: 'GET /modifier-groups/:id/modifiers',
    run: () => B.c.get(`/modifier-groups/${A.group.id}/modifiers`),
    status: [404],
  },
  {
    name: 'POST /modifier-groups/:id/modifiers',
    run: () =>
      B.c.post(`/modifier-groups/${A.group.id}/modifiers`, {
        nameAr: 'x',
        nameEn: 'x',
        priceDelta: 0,
      }),
    status: [404],
  },
  {
    name: 'PATCH /modifiers/:id',
    run: () => B.c.patch(`/modifiers/${A.modifier.id}`, { priceDelta: 1, version: v(A.modifier) }),
    status: [404],
  },
  {
    name: 'DELETE /modifiers/:id',
    run: () => B.c.del(`/modifiers/${A.modifier.id}`),
    status: [404],
  },
  // areas
  { name: 'GET /areas/:id', run: () => B.c.get(`/areas/${A.area.id}`), status: [404] },
  {
    name: 'PATCH /areas/:id',
    run: () => B.c.patch(`/areas/${A.area.id}`, { nameEn: 'pwn', version: v(A.area) }),
    status: [404],
  },
  { name: 'DELETE /areas/:id', run: () => B.c.del(`/areas/${A.area.id}`), status: [404] },
  {
    name: 'GET /areas?branchId=A',
    run: () => B.c.get(`/areas?branchId=${A.tenant.branchId}`),
    status: [404],
  },
  {
    name: 'POST /areas with A branchId',
    run: () => B.c.post('/areas', { nameAr: 'x', nameEn: 'x', branchId: A.tenant.branchId }),
    status: [404],
  },
  // tables
  { name: 'GET /tables/:id', run: () => B.c.get(`/tables/${A.table.id}`), status: [404] },
  {
    name: 'PATCH /tables/:id',
    run: () => B.c.patch(`/tables/${A.table.id}`, { name: 'pwn', version: v(A.table) }),
    status: [404],
  },
  { name: 'DELETE /tables/:id', run: () => B.c.del(`/tables/${A.table.id}`), status: [404] },
  {
    name: 'POST /tables in A area',
    run: () => B.c.post('/tables', { areaId: A.area.id, name: 'pwn' }),
    status: [404],
  },
  {
    name: 'PATCH own table to A area',
    run: () => B.c.patch(`/tables/${B.table.id}`, { areaId: A.area.id, version: v(B.table) }),
    status: [404, 400],
  },
  {
    name: 'GET /tables?branchId=A',
    run: () => B.c.get(`/tables?branchId=${A.tenant.branchId}`),
    status: [404],
  },
  // users
  { name: 'GET /users/:id', run: () => B.c.get(`/users/${A.user.id}`), status: [404] },
  {
    name: 'GET /users/:id (A owner)',
    run: () => B.c.get(`/users/${A.tenant.ownerId}`),
    status: [404],
  },
  {
    name: 'PATCH /users/:id',
    run: () => B.c.patch(`/users/${A.user.id}`, { nameEn: 'pwn', version: v(A.user) }),
    status: [404],
  },
  { name: 'DELETE /users/:id', run: () => B.c.del(`/users/${A.user.id}`), status: [404] },
  {
    name: 'DELETE /users/:id (A owner)',
    run: () => B.c.del(`/users/${A.tenant.ownerId}`),
    status: [404],
  },
  {
    name: 'POST /users in A branch',
    run: () =>
      B.c.post('/users', {
        nameAr: 'x',
        nameEn: 'x',
        role: 'cashier',
        pin: '1111',
        branchId: A.tenant.branchId,
      }),
    status: [404],
  },
  // settings
  {
    name: 'GET /settings?branchId=A',
    run: () => B.c.get(`/settings?branchId=${A.tenant.branchId}`),
    status: [404],
  },
  {
    name: 'PATCH /settings?branchId=A',
    run: () =>
      B.c.patch(`/settings?branchId=${A.tenant.branchId}`, {
        branch: { nameEn: 'pwn', version: 1 },
      }),
    status: [404, 400],
  },
  {
    name: 'PATCH /settings logoUrl = A upload',
    run: () => B.c.patch('/settings', { tenant: { logoUrl: A.uploadUrl, version: 1 } }),
    status: [400],
  },
  // ids that exist elsewhere cannot be claimed by client-supplied id
  {
    name: 'POST /categories reusing A id',
    run: () => B.c.post('/categories', { id: A.category.id, nameAr: 'x', nameEn: 'x' }),
    status: [409],
  },
];

describe('tenant isolation sweep (B attacks A)', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s is refused with no leak', async (_n, c) => {
    const res = await c.run();
    expect(c.status, `${c.name} -> ${res.statusCode} ${res.body}`).toContain(res.statusCode);
    for (const m of aMarkers()) expect(res.body, `leaks ${m}`).not.toContain(m);
  });

  it("left every one of A's rows unchanged", async () => {
    const after = {
      station: json(await A.c.get(`/stations/${A.station.id}`)),
      category: json(await A.c.get(`/categories/${A.category.id}`)),
      group: json(await A.c.get(`/modifier-groups/${A.group.id}`)),
      area: json(await A.c.get(`/areas/${A.area.id}`)),
      table: json(await A.c.get(`/tables/${A.table.id}`)),
      user: json(await A.c.get(`/users/${A.user.id}`)),
    };
    expect(after.station).toEqual(A.station);
    expect(after.category).toEqual(A.category);
    expect(after.area).toEqual(A.area);
    expect(after.table).toEqual(A.table);
    expect(after.user).toEqual(A.user);
    expect(after.group.modifiers).toHaveLength(1);
    expect(after.group.modifiers[0].id).toBe(A.modifier.id);
    expect(after.group.itemCount).toBe(1);
    const item = json(await A.c.get(`/items/${A.item.id}`));
    expect(item.version).toBe(A.item.version);
    expect(item.price).toBe(1500);
    expect(item.modifierGroups).toEqual([{ groupId: A.group.id, sortOrder: 0 }]);
    const mods = json(await A.c.get(`/modifier-groups/${A.group.id}/modifiers`));
    expect(mods.items[0].version).toBe(A.modifier.version);
  });

  it('A cannot write into B either (symmetry spot check)', async () => {
    expect((await A.c.get(`/items/${B.item.id}`)).statusCode).toBe(404);
    expect((await A.c.del(`/tables/${B.table.id}`)).statusCode).toBe(404);
  });
});

describe('lists never include the other tenant', () => {
  const lists = [
    '/stations',
    '/categories',
    '/items',
    '/modifier-groups',
    `/modifier-groups/__B_GROUP__/modifiers`,
    '/areas',
    '/tables',
    '/users',
  ];
  it.each(lists)('B GET %s has none of A', async (path) => {
    const url = path.replace('__B_GROUP__', B.group.id);
    const res = await B.c.get(url);
    expect(res.statusCode).toBe(200);
    expect(json<{ items: unknown[] }>(res).items.length).toBeGreaterThan(0);
    for (const m of aMarkers()) expect(res.body, `${url} leaks ${m}`).not.toContain(m);
  });

  it('filters by A ids come back empty, not A rows', async () => {
    for (const url of [`/items?categoryId=${A.category.id}`, `/tables?areaId=${A.area.id}`]) {
      const res = await B.c.get(url);
      expect(res.statusCode).toBe(200);
      expect(json<{ items: unknown[] }>(res).items).toEqual([]);
    }
  });

  it('GET /settings returns B own tenant only', async () => {
    const res = await B.c.get('/settings');
    expect(res.statusCode).toBe(200);
    for (const m of aMarkers()) expect(res.body).not.toContain(m);
  });
});

describe('/sync/pull with B device token', () => {
  it('contains B data and none of A', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/sync/pull`,
      headers: bearer(B.deviceToken),
    });
    expect(res.statusCode).toBe(200);
    for (const m of aMarkers()) expect(res.body, `pull leaks ${m}`).not.toContain(m);
    const body = res.json() as { entities: Record<string, { id: string }[]> };
    const idsOf = (k: string) => (body.entities[k] ?? []).map((r) => r.id);
    expect(idsOf('items')).toContain(B.item.id);
    expect(idsOf('categories')).toContain(B.category.id);
    expect(idsOf('tables')).toContain(B.table.id);
    expect(idsOf('users')).toContain(B.user.id);
    expect(idsOf('modifiers')).toContain(B.modifier.id);
  });

  it('an unknown-tenant id is never invented: random uuid is 404, not 500', async () => {
    expect((await B.c.get(`/items/${newId()}`)).statusCode).toBe(404);
  });
});
