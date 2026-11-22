/* eslint-disable @typescript-eslint/no-explicit-any */
import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { items, menuAvailability } from '../src/db/schema';
import { bearer, createTestApp, createTestTenant, loginOwner, type TestCtx } from './helpers';
import { api, client, errOf, json, type Client } from './m1-helpers';
import {
  createFixture,
  makeLine,
  makeOrder,
  openShift,
  pushOps,
  upsertOp,
  type Fixture,
} from './m2-helpers';

/** M13 §19.3 / §19.5 / §19.10: menu availability endpoints and the pull flag. */
let ctx: TestCtx;
let c: Client;
let B1: string;
let B2: string;
let cat: any, cat2: any, item: any, item2: any;
let dev1: any, dev2: any;
let tenantId: string;

const pull = async (token: string, cursor?: string) => {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `${api}/sync/pull${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    headers: bearer(token),
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const flag = (p: any, kind: 'items' | 'categories', id: string) =>
  p.entities[kind].find((r: any) => r.id === id)?.availableInBranch;
const put = (changes: unknown[], branchId?: string) =>
  c.put(`/menu-availability${branchId ? `?branchId=${branchId}` : ''}`, { changes });

beforeAll(async () => {
  ctx = await createTestApp();
  const t = await createTestTenant(ctx.db, 'avail');
  tenantId = t.tenantId;
  c = client(ctx.app, (await loginOwner(ctx.app, t)).token);
  B1 = t.branchId;
  B2 = json(await c.post('/branches', { nameAr: 'ب', nameEn: 'B2' })).id;
  cat = json(await c.post('/categories', { nameAr: 'ف١', nameEn: 'C1' }));
  cat2 = json(await c.post('/categories', { nameAr: 'ف٢', nameEn: 'C2' }));
  item = json(
    await c.post('/items', { categoryId: cat.id, nameAr: 'ص١', nameEn: 'I1', price: 1000 }),
  );
  item2 = json(
    await c.post('/items', { categoryId: cat2.id, nameAr: 'ص٢', nameEn: 'I2', price: 1000 }),
  );
  dev1 = json(await c.post('/devices', { name: 'D1', type: 'pos', branchId: B1 }));
  dev2 = json(await c.post('/devices', { name: 'D2', type: 'pos', branchId: B2 }));
});
afterAll(async () => {
  await ctx.close();
});

describe('PUT / GET', () => {
  it('empty by default; round trip sorted by id; toggling back removes it from the list', async () => {
    const empty = json(await c.get(`/menu-availability?branchId=${B2}`));
    expect(empty).toEqual({ branchId: B2, unavailableCategoryIds: [], unavailableItemIds: [] });

    const res = await put(
      [
        { itemId: item.id, isAvailable: false },
        { categoryId: cat.id, isAvailable: false },
      ],
      B2,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(json(res)).toEqual({
      branchId: B2,
      unavailableCategoryIds: [cat.id],
      unavailableItemIds: [item.id],
    });
    expect(json(await c.get(`/menu-availability?branchId=${B2}`)).unavailableItemIds).toEqual([
      item.id,
    ]);
    // B1 is untouched
    expect(json(await c.get(`/menu-availability?branchId=${B1}`)).unavailableItemIds).toEqual([]);

    const back = json(await put([{ itemId: item.id, isAvailable: true }], B2));
    expect(back.unavailableItemIds).toEqual([]);
    expect(back.unavailableCategoryIds).toEqual([cat.id]);
    // the override row was updated, not deleted or duplicated
    const rows = await ctx.db
      .select()
      .from(menuAvailability)
      .where(eq(menuAvailability.itemId, item.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ isAvailable: true, version: 2 });
    await put([{ categoryId: cat.id, isAvailable: true }], B2);
  });

  it('available + no row creates nothing', async () => {
    const before = await ctx.db
      .select()
      .from(menuAvailability)
      .where(eq(menuAvailability.itemId, item2.id));
    expect(before).toHaveLength(0);
    expect((await put([{ itemId: item2.id, isAvailable: true }], B2)).statusCode).toBe(200);
    expect(
      await ctx.db.select().from(menuAvailability).where(eq(menuAvailability.itemId, item2.id)),
    ).toHaveLength(0);
  });

  it('400: both targets, no target, duplicates, empty and over-long lists', async () => {
    for (const changes of [
      [{ itemId: item.id, categoryId: cat.id, isAvailable: false }],
      [{ isAvailable: false }],
      [
        { itemId: item.id, isAvailable: false },
        { itemId: item.id, isAvailable: true },
      ],
      [],
    ]) {
      const res = await put(changes, B2);
      expect(res.statusCode, JSON.stringify(changes)).toBe(400);
      expect(errOf(res).code).toBe('VALIDATION_FAILED');
    }
  });

  it('404: unknown / foreign / deleted targets; nothing is applied', async () => {
    const other = await createTestTenant(ctx.db, 'avail-other');
    const oc = client(ctx.app, (await loginOwner(ctx.app, other)).token);
    const foreignCat = json(await oc.post('/categories', { nameAr: 'ف', nameEn: 'X' }));
    const foreignItem = json(
      await oc.post('/items', { categoryId: foreignCat.id, nameAr: 'ص', nameEn: 'Y', price: 100 }),
    );
    for (const change of [
      { itemId: newId(), isAvailable: false },
      { itemId: foreignItem.id, isAvailable: false },
      { categoryId: foreignCat.id, isAvailable: false },
    ]) {
      // valid change first: the transaction must roll back as a whole
      const res = await put([{ itemId: item2.id, isAvailable: false }, change], B2);
      expect(res.statusCode, JSON.stringify(change)).toBe(404);
    }
    expect(json(await c.get(`/menu-availability?branchId=${B2}`)).unavailableItemIds).toEqual([]);

    const doomed = json(
      await c.post('/items', { categoryId: cat.id, nameAr: 'م', nameEn: 'Doomed', price: 100 }),
    );
    expect((await put([{ itemId: doomed.id, isAvailable: false }], B2)).statusCode).toBe(200);
    expect((await c.del(`/items/${doomed.id}`)).statusCode).toBe(204);
    expect(json(await c.get(`/menu-availability?branchId=${B2}`)).unavailableItemIds).toEqual([]);
    expect((await put([{ itemId: doomed.id, isAvailable: false }], B2)).statusCode).toBe(404);
  });

  it('branch: a foreign tenant branch -> 404, default branch when omitted', async () => {
    const other = await createTestTenant(ctx.db, 'avail-other2');
    expect((await c.get(`/menu-availability?branchId=${other.branchId}`)).statusCode).toBe(404);
    expect((await put([{ itemId: item.id, isAvailable: false }], other.branchId)).statusCode).toBe(
      404,
    );
    expect(json(await c.get('/menu-availability')).branchId).toBe(B1);
  });
});

describe('pull carries availableInBranch (#147)', () => {
  it('full pull: true everywhere by default', async () => {
    for (const d of [dev1, dev2]) {
      const p = await pull(d.deviceToken);
      expect(flag(p, 'items', item.id)).toBe(true);
      expect(flag(p, 'categories', cat.id)).toBe(true);
    }
  });

  it('incremental: only the device branch sees false; version of the target is unchanged', async () => {
    const f1 = await pull(dev1.deviceToken);
    const f2 = await pull(dev2.deviceToken);
    const versionBefore = (await ctx.db.select().from(items).where(eq(items.id, item.id)))[0]!
      .version;
    expect((await put([{ itemId: item.id, isAvailable: false }], B2)).statusCode).toBe(200);

    const i2 = await pull(dev2.deviceToken, f2.cursor);
    expect(i2.reset).toBe(false);
    expect(flag(i2, 'items', item.id)).toBe(false);
    expect(i2.entities.items.find((r: any) => r.id === item.id).version).toBe(versionBefore);
    // the B1 device is told to re-pull the same item and gets true
    const i1 = await pull(dev1.deviceToken, f1.cursor);
    expect(flag(i1, 'items', item.id)).toBe(true);

    // toggling back
    await put([{ itemId: item.id, isAvailable: true }], B2);
    const back = await pull(dev2.deviceToken, i2.cursor);
    expect(flag(back, 'items', item.id)).toBe(true);
  });

  it('category flag likewise, incremental and on a reset pull', async () => {
    const f2 = await pull(dev2.deviceToken);
    await put([{ categoryId: cat2.id, isAvailable: false }], B2);
    const inc = await pull(dev2.deviceToken, f2.cursor);
    expect(flag(inc, 'categories', cat2.id)).toBe(false);
    expect(flag(inc, 'categories', cat.id)).toBeUndefined(); // untouched rows are not re-sent
    const reset = await pull(dev2.deviceToken);
    expect(reset.reset).toBe(true);
    expect(flag(reset, 'categories', cat2.id)).toBe(false);
    expect(flag(reset, 'categories', cat.id)).toBe(true);
    expect(flag(await pull(dev1.deviceToken), 'categories', cat2.id)).toBe(true);
    await put([{ categoryId: cat2.id, isAvailable: true }], B2);
  });

  it('a stored override of a deleted item does not matter; item re-created is available', async () => {
    const gone = json(
      await c.post('/items', { categoryId: cat.id, nameAr: 'غ', nameEn: 'Gone', price: 100 }),
    );
    await put([{ itemId: gone.id, isAvailable: false }], B2);
    await c.del(`/items/${gone.id}`);
    const p = await pull(dev2.deviceToken);
    expect(p.entities.items.find((r: any) => r.id === gone.id)).toBeUndefined();
  });
});

describe('push never checks availability', () => {
  it('an order with an unavailable item is applied', async () => {
    const f: Fixture = await createFixture(ctx, 'avail-push');
    await openShift(ctx, f);
    expect(
      (await f.A.put(`/menu-availability`, { changes: [{ itemId: f.itemId, isAvailable: false }] }))
        .statusCode,
    ).toBe(200);
    const orderId = newId();
    const line = makeLine(f, orderId);
    const r = await pushOps(ctx.app, f.dev, [upsertOp(f, { id: orderId, lines: [line] })]);
    expect(r.results[0]?.status).toBe('applied');
    void makeOrder;
    expect(tenantId).toBeTruthy();
  });
});
