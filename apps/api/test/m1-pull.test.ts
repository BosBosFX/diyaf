import { pullResponseSchema, type PullResponse } from '@diyaf/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addBranch,
  bearer,
  createTestApp,
  createTestTenant,
  loginOwner,
  registerDevice,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { api, client, errOf, json, syncSeq, type Client } from './m1-helpers';

let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;
let a2: Awaited<ReturnType<typeof addBranch>>;
let A: Client;
let dev1: { id: string; token: string }; // branch 1
let dev2: { id: string; token: string }; // branch 2
let devB: { id: string; token: string };

const pull = async (token: string, cursor?: string) => {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `${api}/sync/pull${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`,
    headers: bearer(token),
  });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json() as PullResponse;
  expect(pullResponseSchema.safeParse(body).success).toBe(true);
  expect(JSON.stringify(body)).not.toMatch(/passwordHash|"email"|password_hash/);
  return body;
};
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

let ids_: Record<string, string> = {};

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
  a2 = await addBranch(ctx.db, a);
  const tokenA = (await loginOwner(ctx.app, a)).token;
  A = client(ctx.app, tokenA);
  const d1 = await registerDevice(ctx.app, tokenA, 'pos', 'P1');
  dev1 = { id: d1.body.device.id, token: d1.body.deviceToken };
  const d2res = await A.post('/devices', { name: 'P2', type: 'pos', branchId: a2.branchId });
  dev2 = { id: json(d2res).device.id, token: json(d2res).deviceToken };
  const dB = await registerDevice(ctx.app, (await loginOwner(ctx.app, b)).token, 'pos', 'PB');
  devB = { id: dB.body.device.id, token: dB.body.deviceToken };

  const st = json(await A.post('/stations', { nameAr: 'مطبخ', nameEn: 'Kitchen' }));
  const cat = json(await A.post('/categories', { nameAr: 'فئة', nameEn: 'Cat' }));
  const catOff = json(
    await A.post('/categories', { nameAr: 'مخفية', nameEn: 'Hidden', isActive: false }),
  );
  const item = json(
    await A.post('/items', {
      categoryId: cat.id,
      stationId: st.id,
      nameAr: 'صنف',
      nameEn: 'Item',
      price: 1500,
    }),
  );
  const grp = json(
    await A.post('/modifier-groups', {
      nameAr: 'م',
      nameEn: 'G',
      selection: 'multi',
      minSelect: 0,
      maxSelect: 2,
    }),
  );
  const mod = json(
    await A.post(`/modifier-groups/${grp.id}/modifiers`, {
      nameAr: 'ز',
      nameEn: 'Extra',
      priceDelta: 100,
    }),
  );
  await A.put(`/items/${item.id}/modifier-groups`, { groups: [{ groupId: grp.id, sortOrder: 0 }] });
  const area1 = json(await A.post('/areas', { nameAr: 'أ١', nameEn: 'Area1' }));
  const area2 = json(
    await A.post('/areas', { nameAr: 'أ٢', nameEn: 'Area2', branchId: a2.branchId }),
  );
  const t1 = json(await A.post('/tables', { areaId: area1.id, name: 'T1' }));
  const t2 = json(await A.post('/tables', { areaId: area2.id, name: 'T2' }));
  ids_ = {
    st: st.id,
    cat: cat.id,
    catOff: catOff.id,
    item: item.id,
    grp: grp.id,
    mod: mod.id,
    area1: area1.id,
    area2: area2.id,
    t1: t1.id,
    t2: t2.id,
  };
});
afterAll(async () => {
  await ctx.close();
});

describe('GET /sync/pull auth', () => {
  it('rejects no token, a user token, a bad device token and a revoked device', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: `${api}/sync/pull` })).statusCode).toBe(401);
    const userToken = (await loginOwner(ctx.app, a)).token;
    expect(
      (await ctx.app.inject({ method: 'GET', url: `${api}/sync/pull`, headers: bearer(userToken) }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${api}/sync/pull`,
          headers: bearer('dvt_nope'),
        })
      ).statusCode,
    ).toBe(401);
    const extra = json(await A.post('/devices', { name: 'Tmp', type: 'pos' }));
    await A.post(`/devices/${extra.device.id}/revoke`);
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/sync/pull`,
      headers: bearer(extra.deviceToken),
    });
    expect(res.statusCode).toBe(401);
    expect(errOf(res).code).toBe('DEVICE_REVOKED');
  });
});

describe('full pull', () => {
  it('returns a reset snapshot scoped to the device branch, with the cursor = sync_seq', async () => {
    const r = await pull(dev1.token);
    expect(r.reset).toBe(true);
    expect(r.tombstones).toEqual({});
    expect(r.cursor).toBe(`v1:${await syncSeq(ctx.db, a.tenantId)}`);
    expect(new Date(r.serverTime).getTime()).toBeGreaterThan(Date.now() - 60_000);

    const e = r.entities;
    expect(e.tenant).toHaveLength(1);
    expect(e.tenant[0]).toMatchObject({ id: a.tenantId, currency: 'SAR' });
    expect(e.tenant[0]).not.toHaveProperty('syncSeq');
    expect(e.tenant[0]).not.toHaveProperty('slug');
    expect(ids(e.branches)).toEqual([a.branchId]);
    expect(ids(e.devices)).toEqual([dev1.id]);
    expect(ids(e.stations)).toEqual([ids_.st]);
    expect(ids(e.categories)).toEqual([ids_.cat, ids_.catOff].sort());
    expect(e.categories.find((c) => c.id === ids_.catOff)?.isActive).toBe(false); // inactive = entity
    expect(ids(e.items)).toEqual([ids_.item]);
    expect(e.items[0]).toMatchObject({ price: 1500, vatRateBp: 1500 });
    expect(ids(e.modifierGroups)).toEqual([ids_.grp]);
    expect(ids(e.modifiers)).toEqual([ids_.mod]);
    expect(e.itemModifierGroups).toHaveLength(1);
    expect(e.itemModifierGroups[0]).toMatchObject({ itemId: ids_.item, groupId: ids_.grp });
    expect(ids(e.areas)).toEqual([ids_.area1]);
    expect(ids(e.tables)).toEqual([ids_.t1]);
  });

  it('users: branch null or device branch; pinHash only; never email or passwordHash', async () => {
    const r = await pull(dev1.token);
    const got = ids(r.entities.users);
    expect(got).toEqual([a.ownerId, a.cashierId, a.kitchenId, a2.floatingId].sort());
    expect(got).not.toContain(a2.cashierId);
    for (const u of r.entities.users) {
      expect(Object.keys(u).sort()).toEqual([
        'branchId',
        'id',
        'isActive',
        'nameAr',
        'nameEn',
        'pinHash',
        'role',
        'version',
      ]);
    }
    const cashier = r.entities.users.find((u) => u.id === a.cashierId)!;
    expect(cashier.pinHash).toMatch(/^\$2[aby]\$10\$/);
    expect(r.entities.users.find((u) => u.id === a.ownerId)!.pinHash).toBeNull();
    // branch 2 device
    const r2 = await pull(dev2.token);
    expect(ids(r2.entities.users)).toEqual([a.ownerId, a2.cashierId, a2.floatingId].sort());
    expect(ids(r2.entities.areas)).toEqual([ids_.area2]);
    expect(ids(r2.entities.tables)).toEqual([ids_.t2]);
    expect(ids(r2.entities.branches)).toEqual([a2.branchId]);
    expect(ids(r2.entities.devices)).toEqual([dev2.id]);
  });

  it('inactive users stay entities; a tenant never sees another tenant', async () => {
    const mgr = json(
      await A.post('/users', {
        nameAr: 'م',
        nameEn: 'Off',
        role: 'manager',
        pin: '1212',
        branchId: a.branchId,
        isActive: false,
      }),
    );
    const r = await pull(dev1.token);
    expect(r.entities.users.find((u) => u.id === mgr.id)).toMatchObject({ isActive: false });
    const rb = await pull(devB.token);
    expect(ids(rb.entities.tenant)).toEqual([b.tenantId]);
    expect(rb.entities.items).toEqual([]);
    expect(rb.entities.categories).toEqual([]);
    expect(rb.entities.areas).toEqual([]);
    expect(ids(rb.entities.users)).toEqual([b.ownerId, b.cashierId, b.kitchenId].sort());
    expect(ids(rb.entities.devices)).toEqual([devB.id]);
    expect(JSON.stringify(rb)).not.toContain(a.tenantId);
  });
});

describe('incremental pull', () => {
  it('returns nothing when nothing changed', async () => {
    const first = await pull(dev1.token);
    const again = await pull(dev1.token, first.cursor);
    expect(again.reset).toBe(false);
    expect(again.cursor).toBe(first.cursor);
    for (const k of Object.keys(again.entities) as (keyof typeof again.entities)[])
      expect(again.entities[k], k).toEqual([]);
    expect(again.tombstones).toEqual({});
  });

  it('returns only rows changed since the cursor; tenant only when settings change', async () => {
    const c0 = (await pull(dev1.token)).cursor;
    const patched = await A.patch(`/items/${ids_.item}`, { version: 1, price: 1700 });
    expect(patched.statusCode).toBe(200);
    const r = await pull(dev1.token, c0);
    expect(r.reset).toBe(false);
    expect(ids(r.entities.items)).toEqual([ids_.item]);
    expect(r.entities.items[0]?.price).toBe(1700);
    expect(r.entities.categories).toEqual([]);
    expect(r.entities.tenant).toEqual([]);
    expect(r.cursor).not.toBe(c0);

    const c1 = r.cursor;
    const cur = json(await A.get('/settings'));
    await A.patch('/settings', {
      tenant: { version: cur.tenant.version, nameEn: 'Renamed' },
      branch: { version: cur.branch.version, city: 'Riyadh' },
    });
    const r2 = await pull(dev1.token, c1);
    expect(r2.entities.tenant[0]).toMatchObject({ nameEn: 'Renamed' });
    expect(r2.entities.branches[0]).toMatchObject({ city: 'Riyadh' });
    expect(r2.entities.items).toEqual([]);

    // a user's PIN change arrives with the new hash
    const before = (await pull(dev1.token)).entities.users.find((u) => u.id === a.cashierId)!;
    const c2 = (await pull(dev1.token)).cursor;
    await A.patch(`/users/${a.cashierId}`, { version: before.version, pin: '7777' });
    const r3 = await pull(dev1.token, c2);
    expect(ids(r3.entities.users)).toEqual([a.cashierId]);
    expect(r3.entities.users[0]?.pinHash).not.toBe(before.pinHash);
  });

  it('nested changes: modifier and link edits are picked up', async () => {
    const c0 = (await pull(dev1.token)).cursor;
    const m = json(
      await A.post(`/modifier-groups/${ids_.grp}/modifiers`, { nameAr: 'ج', nameEn: 'New mod' }),
    );
    await A.put(`/items/${ids_.item}/modifier-groups`, { groups: [] });
    const r = await pull(dev1.token, c0);
    expect(ids(r.entities.modifiers)).toEqual([m.id]);
    expect(r.entities.modifierGroups).toEqual([]);
    expect(r.entities.itemModifierGroups).toEqual([]);
    expect(r.tombstones.itemModifierGroups).toHaveLength(1);
    await A.put(`/items/${ids_.item}/modifier-groups`, {
      groups: [{ groupId: ids_.grp, sortOrder: 1 }],
    });
  });

  it('is consistent when a pull is a no-op after a rolled-back write', async () => {
    const c0 = (await pull(dev1.token)).cursor;
    const bad = await A.post('/items', {
      categoryId: b.tenantId,
      nameAr: 'x',
      nameEn: 'x',
      price: 1,
    });
    expect(bad.statusCode).toBe(404); // a uuid that is not a category: rolled back, no seq consumed
    const bad2 = await A.patch(`/items/${ids_.item}`, { version: 999, price: 5 });
    expect(bad2.statusCode).toBe(409);
    const r = await pull(dev1.token, c0);
    expect(r.cursor).toBe(c0);
    expect(r.entities.items).toEqual([]);
  });
});

describe('tombstones', () => {
  it('soft-deleted rows come as tombstones (not entities); cascade children too', async () => {
    const cat = json(await A.post('/categories', { nameAr: 'ح', nameEn: 'Del' }));
    const item = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'i', nameEn: 'i', price: 1 }),
    );
    const grp = json(
      await A.post('/modifier-groups', {
        nameAr: 'g',
        nameEn: 'g',
        selection: 'multi',
        minSelect: 0,
        maxSelect: 2,
      }),
    );
    const mod = json(
      await A.post(`/modifier-groups/${grp.id}/modifiers`, { nameAr: 'm', nameEn: 'm' }),
    );
    await A.put(`/items/${item.id}/modifier-groups`, {
      groups: [{ groupId: grp.id, sortOrder: 0 }],
    });
    const c0 = (await pull(dev1.token)).cursor;

    await A.del(`/items/${item.id}`);
    await A.del(`/categories/${cat.id}`);
    await A.del(`/modifier-groups/${grp.id}`);
    const r = await pull(dev1.token, c0);
    expect(r.reset).toBe(false);
    expect(r.entities.items).toEqual([]);
    expect(r.entities.categories).toEqual([]);
    expect(r.tombstones.items).toEqual([item.id]);
    expect(r.tombstones.categories).toEqual([cat.id]);
    expect(r.tombstones.modifierGroups).toEqual([grp.id]);
    expect(r.tombstones.modifiers).toEqual([mod.id]);
    expect(r.tombstones.itemModifierGroups).toHaveLength(1);

    // a full pull has neither the rows nor tombstones
    const full = await pull(dev1.token);
    expect(full.tombstones).toEqual({});
    expect(ids(full.entities.items)).not.toContain(item.id);
    // tombstones are not repeated once the cursor moved on
    expect((await pull(dev1.token, r.cursor)).tombstones).toEqual({});
  });

  it('areas and tables tombstones are filtered by the device branch', async () => {
    const c1 = (await pull(dev1.token)).cursor;
    const c2 = (await pull(dev2.token)).cursor;
    const area = json(
      await A.post('/areas', { nameAr: 'خ', nameEn: 'B2 only', branchId: a2.branchId }),
    );
    const table = json(await A.post('/tables', { areaId: area.id, name: 'B2T' }));
    await A.del(`/tables/${table.id}`);
    await A.del(`/areas/${area.id}`);
    const r1 = await pull(dev1.token, c1);
    expect(r1.tombstones.areas).toBeUndefined();
    expect(r1.tombstones.tables).toBeUndefined();
    expect(r1.entities.areas).toEqual([]);
    const r2 = await pull(dev2.token, c2);
    expect(r2.tombstones.areas).toEqual([area.id]);
    expect(r2.tombstones.tables).toEqual([table.id]);
  });

  it('deleted users are tombstones; a user moved out of the branch is a tombstone, and an entity for the new branch', async () => {
    const mgr = json(
      await A.post('/users', {
        nameAr: 'م',
        nameEn: 'Mover',
        role: 'manager',
        pin: '1212',
        branchId: a.branchId,
      }),
    );
    const gone = json(
      await A.post('/users', {
        nameAr: 'ح',
        nameEn: 'Gone',
        role: 'kitchen',
        pin: '1212',
        branchId: a.branchId,
      }),
    );
    const c1 = (await pull(dev1.token)).cursor;
    const c2 = (await pull(dev2.token)).cursor;
    expect(
      json(await A.patch(`/users/${mgr.id}`, { version: 1, branchId: a2.branchId })).branchId,
    ).toBe(a2.branchId);
    await A.del(`/users/${gone.id}`);

    const r1 = await pull(dev1.token, c1);
    expect(r1.entities.users).toEqual([]);
    expect([...(r1.tombstones.users ?? [])].sort()).toEqual([mgr.id, gone.id].sort());
    const r2 = await pull(dev2.token, c2);
    expect(ids(r2.entities.users)).toEqual([mgr.id]);
    expect(r2.tombstones.users ?? []).not.toContain(mgr.id);
  });

  it('a device never receives other devices', async () => {
    const r = await pull(dev1.token);
    expect(ids(r.entities.devices)).toEqual([dev1.id]);
    await A.post(`/devices/${dev2.id}/revoke`);
    const inc = await pull(dev1.token, r.cursor);
    expect(inc.entities.devices).toEqual([]);
  });
});

describe('cursor handling', () => {
  it.each([['v1:0'], ['v2:5'], ['garbage'], ['v1:-3'], ['v1:abc'], ['v1:999999999']])(
    'cursor %s -> full snapshot with reset',
    async (cursor) => {
      const r = await pull(dev1.token, cursor);
      expect(r.reset).toBe(true);
      expect(r.tombstones).toEqual({});
      expect(r.entities.items.length).toBeGreaterThan(0);
      expect(r.cursor).toBe(`v1:${await syncSeq(ctx.db, a.tenantId)}`);
    },
  );

  it('an absent cursor is a full pull with reset', async () => {
    const r = await pull(dev1.token);
    expect(r.reset).toBe(true);
  });

  it('a full pull includes rows stamped change_seq = 0 (seeded) and the tenant row', async () => {
    const fresh = await createTestTenant(ctx.db, 'Fresh');
    const tk = (await loginOwner(ctx.app, fresh)).token;
    const d = await registerDevice(ctx.app, tk);
    const r = await pull(d.body.deviceToken);
    expect(r.reset).toBe(true);
    expect(ids(r.entities.branches)).toEqual([fresh.branchId]);
    expect(ids(r.entities.tenant)).toEqual([fresh.tenantId]);
    expect(ids(r.entities.users)).toEqual([fresh.ownerId, fresh.cashierId, fresh.kitchenId].sort());
    // seeded tenant: change_seq 0 rows are returned even though the cursor moved
    const inc = await pull(d.body.deviceToken, r.cursor);
    expect(inc.entities.users).toEqual([]);
  });
});
