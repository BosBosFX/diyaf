import { newId } from '@diyaf/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  itemModifierGroups,
  items,
  kitchenStations,
  modifierGroups,
  modifiers,
} from '../src/db/schema';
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
import { api, client, errOf, json, syncSeq, type Client } from './m1-helpers';

let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;
let A: Client;
let B: Client;

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
  A = client(ctx.app, (await loginOwner(ctx.app, a)).token);
  B = client(ctx.app, (await loginOwner(ctx.app, b)).token);
});
afterAll(async () => {
  await ctx.close();
});

const seqOf = (t: TestTenant) => syncSeq(ctx.db, t.tenantId);

describe('back-office guard', () => {
  const urls = [
    '/stations',
    '/categories',
    '/items',
    '/modifier-groups',
    '/areas',
    '/tables',
    '/users',
    '/settings',
  ];

  it('rejects no token, a device token, a PIN session and a cashier JWT on every M1 route', async () => {
    const owner = (await loginOwner(ctx.app, a)).token;
    const dev = await registerDevice(ctx.app, owner);
    const pin = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dev.body.deviceToken),
      payload: { userId: a.cashierId, pin: a.cashierPin },
    });
    expect(pin.statusCode).toBe(200);
    const pinToken = json<{ accessToken: string }>(pin).accessToken;
    const cashierPwd = forgeJwt(claimsFor(a, { sub: a.cashierId, role: 'cashier' }));
    const managerPwd = forgeJwt(claimsFor(a, { sub: a.cashierId, role: 'manager' }));
    for (const url of urls) {
      expect((await ctx.app.inject({ method: 'GET', url: `${api}${url}` })).statusCode, url).toBe(
        401,
      );
      for (const t of [dev.body.deviceToken, pinToken, cashierPwd, managerPwd])
        expect((await client(ctx.app, t).get(url)).statusCode, url).toBe(403);
    }
    // Writes and upload as well, and validation must not run before auth.
    expect((await client(ctx.app, pinToken).post('/items', { nope: 1 })).statusCode).toBe(403);
    expect((await client(ctx.app, pinToken).post('/uploads')).statusCode).toBe(403);
    expect((await client(ctx.app, cashierPwd).del(`/users/${a.ownerId}`)).statusCode).toBe(403);
  });
});

describe('stations', () => {
  it('create, list, get, patch, version conflict, delete', async () => {
    const before = await seqOf(a);
    const created = await A.post('/stations', { nameAr: 'مشويات', nameEn: 'Grill', sortOrder: 2 });
    expect(created.statusCode).toBe(201);
    const s = json(created);
    expect(s).toMatchObject({ nameEn: 'Grill', sortOrder: 2, version: 1 });
    expect(await seqOf(a)).toBe(before + 1);
    const [row] = await ctx.db.select().from(kitchenStations).where(eq(kitchenStations.id, s.id));
    expect(row?.changeSeq).toBe(before + 1);

    const list = json(await A.get('/stations')).items;
    expect(list.map((x: { id: string }) => x.id)).toContain(s.id);
    expect(json(await A.get(`/stations/${s.id}`)).nameAr).toBe('مشويات');

    const patched = await A.patch(`/stations/${s.id}`, { version: 1, nameEn: 'Grill 2' });
    expect(patched.statusCode).toBe(200);
    expect(json(patched)).toMatchObject({ nameEn: 'Grill 2', nameAr: 'مشويات', version: 2 });

    const stale = await A.patch(`/stations/${s.id}`, { version: 1, nameEn: 'x' });
    expect(stale.statusCode).toBe(409);
    expect(errOf(stale)).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 2 },
    });

    const seqBeforeDel = await seqOf(a);
    expect((await A.del(`/stations/${s.id}`)).statusCode).toBe(204);
    expect((await A.get(`/stations/${s.id}`)).statusCode).toBe(404);
    expect((await A.del(`/stations/${s.id}`)).statusCode).toBe(404);
    const [dead] = await ctx.db.select().from(kitchenStations).where(eq(kitchenStations.id, s.id));
    expect(dead?.deletedAt).not.toBeNull();
    expect(dead?.changeSeq).toBe(seqBeforeDel + 1);
    expect(dead?.version).toBe(3);
  });

  it('client id: used, and a duplicate is 409 id_exists (even across tenants)', async () => {
    const id = newId();
    expect((await A.post('/stations', { id, nameAr: 'ا', nameEn: 'a' })).statusCode).toBe(201);
    const dup = await A.post('/stations', { id, nameAr: 'ا', nameEn: 'a' });
    expect(dup.statusCode).toBe(409);
    expect(errOf(dup).details).toEqual({ reason: 'id_exists' });
    const cross = await B.post('/stations', { id, nameAr: 'ا', nameEn: 'a' });
    expect(errOf(cross).details).toEqual({ reason: 'id_exists' });
  });

  it('delete is blocked by live items and by non-revoked devices', async () => {
    const st = json(await A.post('/stations', { nameAr: 'ب', nameEn: 'b' }));
    const cat = json(await A.post('/categories', { nameAr: 'ف', nameEn: 'f' }));
    const item = json(
      await A.post('/items', {
        categoryId: cat.id,
        stationId: st.id,
        nameAr: 'ص',
        nameEn: 'p',
        price: 100,
      }),
    );
    const blocked = await A.del(`/stations/${st.id}`);
    expect(blocked.statusCode).toBe(409);
    expect(errOf(blocked)).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'has_dependants' },
    });
    expect(errOf(blocked).details.dependants.items).toBe(1);
    await A.del(`/items/${item.id}`);
    const dev = await A.post('/devices', { name: 'K', type: 'kds', stationId: st.id });
    expect(dev.statusCode).toBe(201);
    const blocked2 = await A.del(`/stations/${st.id}`);
    expect(errOf(blocked2).details.dependants.devices).toBe(1);
    await A.post(`/devices/${json(dev).device.id}/revoke`);
    expect((await A.del(`/stations/${st.id}`)).statusCode).toBe(204);
  });

  it('is tenant-isolated', async () => {
    const s = json(await A.post('/stations', { nameAr: 'خاص', nameEn: 'Private' }));
    expect((await B.get(`/stations/${s.id}`)).statusCode).toBe(404);
    expect((await B.patch(`/stations/${s.id}`, { version: 1, nameEn: 'hack' })).statusCode).toBe(
      404,
    );
    expect((await B.del(`/stations/${s.id}`)).statusCode).toBe(404);
    expect(json(await B.get('/stations')).items.map((x: { id: string }) => x.id)).not.toContain(
      s.id,
    );
    expect(json(await A.get(`/stations/${s.id}`)).nameEn).toBe('Private');
  });

  it('ignores tenantId in the body and validates input', async () => {
    const s = json(await A.post('/stations', { nameAr: 'ت', nameEn: 't', tenantId: b.tenantId }));
    const [row] = await ctx.db.select().from(kitchenStations).where(eq(kitchenStations.id, s.id));
    expect(row?.tenantId).toBe(a.tenantId);
    const bad = await A.post('/stations', { nameAr: '', nameEn: 'x' });
    expect(bad.statusCode).toBe(400);
    expect(errOf(bad).code).toBe('VALIDATION_FAILED');
  });
});

describe('categories', () => {
  it('crud, ordering and inactive rows in lists', async () => {
    const c2 = json(
      await A.post('/categories', {
        nameAr: 'ب',
        nameEn: 'B',
        sortOrder: 5,
        isActive: false,
        color: '#112233',
      }),
    );
    const c1 = json(await A.post('/categories', { nameAr: 'أ', nameEn: 'A', sortOrder: 4 }));
    expect(c2).toMatchObject({ isActive: false, color: '#112233', imageUrl: null });
    const ids = json(await A.get('/categories')).items.map((x: { id: string }) => x.id);
    expect(ids.indexOf(c1.id)).toBeLessThan(ids.indexOf(c2.id));
    expect(ids).toContain(c2.id); // inactive still listed

    const p = await A.patch(`/categories/${c1.id}`, { version: 1, color: null, isActive: false });
    expect(json(p)).toMatchObject({ color: null, isActive: false, version: 2 });
    expect((await A.patch(`/categories/${c1.id}`, { version: 1 })).statusCode).toBe(409);
    expect((await A.get(`/categories/${c1.id}`)).statusCode).toBe(200);
    expect((await A.del(`/categories/${c1.id}`)).statusCode).toBe(204);
    expect((await A.get(`/categories/${c1.id}`)).statusCode).toBe(404);
  });

  it('delete is blocked by live items (active or not)', async () => {
    const cat = json(await A.post('/categories', { nameAr: 'س', nameEn: 'S' }));
    const item = json(
      await A.post('/items', {
        categoryId: cat.id,
        nameAr: 'ص',
        nameEn: 'p',
        price: 100,
        isActive: false,
      }),
    );
    const res = await A.del(`/categories/${cat.id}`);
    expect(res.statusCode).toBe(409);
    expect(errOf(res).details).toEqual({ reason: 'has_dependants', dependants: { items: 1 } });
    await A.del(`/items/${item.id}`);
    expect((await A.del(`/categories/${cat.id}`)).statusCode).toBe(204);
  });

  it('image urls must be uploads of the same tenant', async () => {
    const own = `/uploads/${a.tenantId}/${newId()}.jpg`;
    const foreign = `/uploads/${b.tenantId}/${newId()}.jpg`;
    const ok = await A.post('/categories', { nameAr: 'ص', nameEn: 'P', imageUrl: own });
    expect(ok.statusCode).toBe(201);
    expect(json(ok).imageUrl).toBe(own);
    const bad = await A.post('/categories', { nameAr: 'ص', nameEn: 'P', imageUrl: foreign });
    expect(bad.statusCode).toBe(400);
    expect(errOf(bad).details).toEqual([{ path: ['imageUrl'], message: 'foreign_upload' }]);
    const bad2 = await A.patch(`/categories/${json(ok).id}`, { version: 1, imageUrl: foreign });
    expect(errOf(bad2).details).toEqual([{ path: ['imageUrl'], message: 'foreign_upload' }]);
    expect(
      (await A.post('/categories', { nameAr: 'ص', nameEn: 'P', imageUrl: 'http://evil/x.jpg' }))
        .statusCode,
    ).toBe(400);
  });

  it('is tenant-isolated', async () => {
    const c = json(await A.post('/categories', { nameAr: 'ع', nameEn: 'Own' }));
    expect((await B.get(`/categories/${c.id}`)).statusCode).toBe(404);
    expect((await B.patch(`/categories/${c.id}`, { version: 1, nameEn: 'x' })).statusCode).toBe(
      404,
    );
    expect((await B.del(`/categories/${c.id}`)).statusCode).toBe(404);
  });
});

describe('items and modifier links', () => {
  let cat: { id: string };
  let grp1: { id: string };
  let grp2: { id: string };

  beforeAll(async () => {
    cat = json(await A.post('/categories', { nameAr: 'رئيسية', nameEn: 'Mains' }));
    grp1 = json(
      await A.post('/modifier-groups', {
        nameAr: 'حجم',
        nameEn: 'Size',
        selection: 'single',
        minSelect: 1,
        maxSelect: 1,
      }),
    );
    grp2 = json(
      await A.post('/modifier-groups', {
        nameAr: 'إضافات',
        nameEn: 'Extras',
        selection: 'multi',
        minSelect: 0,
        maxSelect: 3,
      }),
    );
  });

  it('crud with filter, links embedded, defaults applied', async () => {
    const created = await A.post('/items', {
      categoryId: cat.id,
      nameAr: 'برجر',
      nameEn: 'Burger',
      price: 3500,
    });
    expect(created.statusCode).toBe(201);
    const it1 = json(created);
    expect(it1).toMatchObject({
      price: 3500,
      vatRateBp: 1500,
      isActive: true,
      sortOrder: 0,
      modifierGroups: [],
      stationId: null,
      imageUrl: null,
    });

    const other = json(await A.post('/categories', { nameAr: 'x', nameEn: 'x' }));
    expect(
      json(await A.get(`/items?categoryId=${cat.id}`)).items.map((x: { id: string }) => x.id),
    ).toContain(it1.id);
    expect(json(await A.get(`/items?categoryId=${other.id}`)).items).toEqual([]);
    expect(json(await A.get(`/items?categoryId=${newId()}`)).items).toEqual([]);

    const p = await A.patch(`/items/${it1.id}`, {
      version: 1,
      price: 4000,
      descriptionEn: 'Tasty',
      sku: 'B1',
    });
    expect(json(p)).toMatchObject({ price: 4000, descriptionEn: 'Tasty', sku: 'B1', version: 2 });
    const p2 = await A.patch(`/items/${it1.id}`, { version: 2, descriptionEn: null });
    expect(json(p2).descriptionEn).toBeNull();
    expect((await A.patch(`/items/${it1.id}`, { version: 2, price: 1 })).statusCode).toBe(409);
    expect((await A.patch(`/items/${it1.id}`, { version: 3, price: -1 })).statusCode).toBe(400);
    expect((await A.patch(`/items/${it1.id}`, { version: 3, price: 12.5 })).statusCode).toBe(400);
    expect((await A.get(`/items/${it1.id}`)).statusCode).toBe(200);
    expect((await A.del(`/items/${it1.id}`)).statusCode).toBe(204);
    expect((await A.get(`/items/${it1.id}`)).statusCode).toBe(404);
  });

  it('refuses foreign category/station references (404) and tenant ids in the body', async () => {
    const foreignCat = json(await B.post('/categories', { nameAr: 'غ', nameEn: 'Foreign' }));
    const foreignSt = json(await B.post('/stations', { nameAr: 'غ', nameEn: 'Foreign' }));
    const before = await seqOf(a);
    const r1 = await A.post('/items', {
      categoryId: foreignCat.id,
      nameAr: 'x',
      nameEn: 'x',
      price: 1,
    });
    expect(r1.statusCode).toBe(404);
    expect(
      (
        await A.post('/items', {
          categoryId: cat.id,
          stationId: foreignSt.id,
          nameAr: 'x',
          nameEn: 'x',
          price: 1,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await A.post('/items', { categoryId: newId(), nameAr: 'x', nameEn: 'x', price: 1 }))
        .statusCode,
    ).toBe(404);
    expect(await seqOf(a)).toBe(before); // rolled back, no seq consumed

    const mine = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'm', nameEn: 'm', price: 1 }),
    );
    expect(
      (await A.patch(`/items/${mine.id}`, { version: 1, categoryId: foreignCat.id })).statusCode,
    ).toBe(404);
    expect(
      (await A.patch(`/items/${mine.id}`, { version: 1, stationId: foreignSt.id })).statusCode,
    ).toBe(404);
    // tenant B cannot touch or see A's item
    expect((await B.get(`/items/${mine.id}`)).statusCode).toBe(404);
    expect((await B.patch(`/items/${mine.id}`, { version: 1, price: 5 })).statusCode).toBe(404);
    expect((await B.del(`/items/${mine.id}`)).statusCode).toBe(404);
    expect((await B.put(`/items/${mine.id}/modifier-groups`, { groups: [] })).statusCode).toBe(404);
    expect(json(await B.get('/items')).items.map((x: { id: string }) => x.id)).not.toContain(
      mine.id,
    );
  });

  it('PUT modifier-groups replaces the set, stamps change_seq, never bumps the item version', async () => {
    const item = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'ل', nameEn: 'Linked', price: 100 }),
    );
    const s0 = await seqOf(a);
    const r1 = await A.put(`/items/${item.id}/modifier-groups`, {
      groups: [
        { groupId: grp1.id, sortOrder: 2 },
        { groupId: grp2.id, sortOrder: 1 },
      ],
    });
    expect(r1.statusCode).toBe(200);
    expect(json(r1)).toMatchObject({
      version: 1,
      modifierGroups: [
        { groupId: grp2.id, sortOrder: 1 },
        { groupId: grp1.id, sortOrder: 2 },
      ],
    });
    expect(await seqOf(a)).toBe(s0 + 1);
    const links = await ctx.db
      .select()
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, item.id));
    expect(links).toHaveLength(2);
    expect(links.every((l) => l.changeSeq === s0 + 1)).toBe(true);
    const keepId = links.find((l) => l.groupId === grp1.id)!.id;

    // grp1 reorder, grp2 removed
    const r2 = await A.put(`/items/${item.id}/modifier-groups`, {
      groups: [{ groupId: grp1.id, sortOrder: 9 }],
    });
    expect(json(r2).modifierGroups).toEqual([{ groupId: grp1.id, sortOrder: 9 }]);
    const after = await ctx.db
      .select()
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, item.id));
    const kept = after.find((l) => l.id === keepId)!;
    expect(kept).toMatchObject({ sortOrder: 9, version: 2, changeSeq: s0 + 2, deletedAt: null });
    const gone = after.find((l) => l.groupId === grp2.id)!;
    expect(gone.deletedAt).not.toBeNull();
    expect(gone.changeSeq).toBe(s0 + 2);

    // unchanged re-PUT leaves the row alone; re-link grp2 inserts a NEW row
    const r3 = await A.put(`/items/${item.id}/modifier-groups`, {
      groups: [
        { groupId: grp1.id, sortOrder: 9 },
        { groupId: grp2.id, sortOrder: 0 },
      ],
    });
    expect(r3.statusCode).toBe(200);
    const after3 = await ctx.db
      .select()
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, item.id));
    expect(after3).toHaveLength(3);
    expect(after3.find((l) => l.id === keepId)).toMatchObject({ version: 2, changeSeq: s0 + 2 });
    expect(after3.filter((l) => l.groupId === grp2.id && !l.deletedAt)).toHaveLength(1);
    expect(json(await A.get(`/items/${item.id}`)).version).toBe(1);

    expect(
      json(await A.put(`/items/${item.id}/modifier-groups`, { groups: [] })).modifierGroups,
    ).toEqual([]);
  });

  it('PUT rejects foreign/duplicate groups; delete cascades links with the same change_seq', async () => {
    const item = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'ك', nameEn: 'Cascade', price: 100 }),
    );
    const foreignGroup = json(
      await B.post('/modifier-groups', {
        nameAr: 'g',
        nameEn: 'g',
        selection: 'multi',
        minSelect: 0,
        maxSelect: 2,
      }),
    );
    expect(
      (
        await A.put(`/items/${item.id}/modifier-groups`, {
          groups: [{ groupId: foreignGroup.id, sortOrder: 0 }],
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await A.put(`/items/${item.id}/modifier-groups`, {
          groups: [
            { groupId: grp1.id, sortOrder: 0 },
            { groupId: grp1.id, sortOrder: 1 },
          ],
        })
      ).statusCode,
    ).toBe(400);
    await A.put(`/items/${item.id}/modifier-groups`, {
      groups: [{ groupId: grp1.id, sortOrder: 0 }],
    });
    const s = await seqOf(a);
    expect((await A.del(`/items/${item.id}`)).statusCode).toBe(204);
    const links = await ctx.db
      .select()
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.itemId, item.id));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ changeSeq: s + 1 });
    expect(links[0]?.deletedAt).not.toBeNull();
    const [itemRow] = await ctx.db.select().from(items).where(eq(items.id, item.id));
    expect(itemRow?.changeSeq).toBe(s + 1);
  });
});

describe('modifier groups and modifiers', () => {
  it('crud, selection rules, children embedded, itemCount', async () => {
    const created = await A.post('/modifier-groups', {
      nameAr: 'نكهة',
      nameEn: 'Flavour',
      selection: 'multi',
      minSelect: 0,
      maxSelect: 2,
    });
    expect(created.statusCode).toBe(201);
    const g = json(created);
    expect(g).toMatchObject({ modifiers: [], itemCount: 0, version: 1 });

    // create validation: single must have max 1
    const badCreate = await A.post('/modifier-groups', {
      nameAr: 'x',
      nameEn: 'x',
      selection: 'single',
      minSelect: 0,
      maxSelect: 3,
    });
    expect(badCreate.statusCode).toBe(400);

    const m2 = json(
      await A.post(`/modifier-groups/${g.id}/modifiers`, {
        nameAr: 'ب',
        nameEn: 'B',
        priceDelta: 200,
        sortOrder: 2,
      }),
    );
    const m1 = json(
      await A.post(`/modifier-groups/${g.id}/modifiers`, {
        nameAr: 'أ',
        nameEn: 'A',
        isDefault: true,
        isActive: false,
        sortOrder: 1,
      }),
    );
    expect(m1).toMatchObject({ priceDelta: 0, isDefault: true, isActive: false, groupId: g.id });
    const full = json(await A.get(`/modifier-groups/${g.id}`));
    expect(full.modifiers.map((m: { id: string }) => m.id)).toEqual([m1.id, m2.id]);
    expect(json(await A.get(`/modifier-groups/${g.id}/modifiers`)).items).toHaveLength(2);

    // item count uses live items only
    const cat = json(await A.post('/categories', { nameAr: 'ف', nameEn: 'F' }));
    const i1 = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'i', nameEn: 'i', price: 1 }),
    );
    const i2 = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'j', nameEn: 'j', price: 1 }),
    );
    await A.put(`/items/${i1.id}/modifier-groups`, { groups: [{ groupId: g.id, sortOrder: 0 }] });
    await A.put(`/items/${i2.id}/modifier-groups`, { groups: [{ groupId: g.id, sortOrder: 0 }] });
    expect(json(await A.get(`/modifier-groups/${g.id}`)).itemCount).toBe(2);
    await A.del(`/items/${i2.id}`);
    expect(json(await A.get(`/modifier-groups/${g.id}`)).itemCount).toBe(1);

    // PATCH validates the merged row
    const bad = await A.patch(`/modifier-groups/${g.id}`, { version: 1, selection: 'single' });
    expect(bad.statusCode).toBe(400);
    expect(errOf(bad).details).toEqual([{ path: ['maxSelect'], message: 'single_max_must_be_1' }]);
    const bad2 = await A.patch(`/modifier-groups/${g.id}`, { version: 1, minSelect: 5 });
    expect(errOf(bad2).details[0].message).toBe('min_gt_max');
    const ok = await A.patch(`/modifier-groups/${g.id}`, {
      version: 1,
      selection: 'single',
      maxSelect: 1,
      minSelect: 1,
    });
    expect(ok.statusCode).toBe(200);
    expect(json(ok)).toMatchObject({
      selection: 'single',
      version: 2,
      modifiers: expect.any(Array),
    });
    expect(
      (await A.patch(`/modifier-groups/${g.id}`, { version: 1, nameEn: 'x' })).statusCode,
    ).toBe(409);

    // modifier patch / version conflict / delete; group version untouched
    const pm = await A.patch(`/modifiers/${m2.id}`, { version: 1, priceDelta: 300 });
    expect(json(pm)).toMatchObject({ priceDelta: 300, version: 2 });
    const stale = await A.patch(`/modifiers/${m2.id}`, { version: 1, priceDelta: 1 });
    expect(errOf(stale)).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 2 },
    });
    expect(json(await A.get(`/modifier-groups/${g.id}`)).version).toBe(2);
    expect((await A.del(`/modifiers/${m1.id}`)).statusCode).toBe(204);
    expect((await A.del(`/modifiers/${m1.id}`)).statusCode).toBe(404);
    expect(json(await A.get(`/modifier-groups/${g.id}`)).modifiers).toHaveLength(1);
  });

  it('delete cascades modifiers and item links with one change_seq', async () => {
    const g = json(
      await A.post('/modifier-groups', {
        nameAr: 'ح',
        nameEn: 'Del',
        selection: 'multi',
        minSelect: 0,
        maxSelect: 2,
      }),
    );
    const m = json(
      await A.post(`/modifier-groups/${g.id}/modifiers`, { nameAr: 'm', nameEn: 'm' }),
    );
    const cat = json(await A.post('/categories', { nameAr: 'ف', nameEn: 'F' }));
    const item = json(
      await A.post('/items', { categoryId: cat.id, nameAr: 'i', nameEn: 'i', price: 1 }),
    );
    await A.put(`/items/${item.id}/modifier-groups`, { groups: [{ groupId: g.id, sortOrder: 0 }] });
    const s = await seqOf(a);
    expect((await A.del(`/modifier-groups/${g.id}`)).statusCode).toBe(204);
    expect(await seqOf(a)).toBe(s + 1);
    const [grow] = await ctx.db.select().from(modifierGroups).where(eq(modifierGroups.id, g.id));
    const [mrow] = await ctx.db.select().from(modifiers).where(eq(modifiers.id, m.id));
    const [lrow] = await ctx.db
      .select()
      .from(itemModifierGroups)
      .where(and(eq(itemModifierGroups.groupId, g.id)));
    for (const r of [grow, mrow, lrow]) {
      expect(r?.deletedAt).not.toBeNull();
      expect(r?.changeSeq).toBe(s + 1);
    }
    expect(json(await A.get(`/items/${item.id}`)).modifierGroups).toEqual([]);
    expect((await A.get(`/modifier-groups/${g.id}/modifiers`)).statusCode).toBe(404);
    expect(
      (await A.post(`/modifier-groups/${g.id}/modifiers`, { nameAr: 'z', nameEn: 'z' })).statusCode,
    ).toBe(404);
  });

  it('is tenant-isolated, including nested modifiers', async () => {
    const g = json(
      await A.post('/modifier-groups', {
        nameAr: 'ع',
        nameEn: 'Own',
        selection: 'multi',
        minSelect: 0,
        maxSelect: 2,
      }),
    );
    const m = json(
      await A.post(`/modifier-groups/${g.id}/modifiers`, { nameAr: 'm', nameEn: 'm' }),
    );
    expect((await B.get(`/modifier-groups/${g.id}`)).statusCode).toBe(404);
    expect((await B.get(`/modifier-groups/${g.id}/modifiers`)).statusCode).toBe(404);
    expect(
      (await B.post(`/modifier-groups/${g.id}/modifiers`, { nameAr: 'x', nameEn: 'x' })).statusCode,
    ).toBe(404);
    expect(
      (await B.patch(`/modifier-groups/${g.id}`, { version: 1, nameEn: 'x' })).statusCode,
    ).toBe(404);
    expect((await B.patch(`/modifiers/${m.id}`, { version: 1, nameEn: 'x' })).statusCode).toBe(404);
    expect((await B.del(`/modifiers/${m.id}`)).statusCode).toBe(404);
    expect((await B.del(`/modifier-groups/${g.id}`)).statusCode).toBe(404);
    expect(json(await A.get(`/modifier-groups/${g.id}`)).modifiers).toHaveLength(1);
    // ensure the DB rows are untouched
    const [row] = await ctx.db.select().from(modifiers).where(eq(modifiers.id, m.id));
    expect(row).toMatchObject({ version: 1, deletedAt: null, tenantId: a.tenantId });
  });
});

describe('categories table sanity', () => {
  it('stored rows carry the caller tenant', async () => {
    const c = json(await A.post('/categories', { nameAr: 'ت', nameEn: 'T' }));
    const [row] = await ctx.db.select().from(categories).where(eq(categories.id, c.id));
    expect(row?.tenantId).toBe(a.tenantId);
  });
});
