import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { branches } from '../src/db/schema';
import { bearer, createTestApp, createTestTenant, loginOwner, type TestCtx } from './helpers';
import { api, client, errOf, json, type Client } from './m1-helpers';
import { closeShiftRow, createFixture, openShift } from './m2-helpers';

/** M13 §19.3 / §19.10: branches CRUD, codes, deactivation rules, inactive targets, pull of the new address. */
let ctx: TestCtx;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});

async function owner(label: string) {
  const t = await createTestTenant(ctx.db, label);
  const token = (await loginOwner(ctx.app, t)).token;
  return { t, token, c: client(ctx.app, token) };
}

const pull = async (deviceToken: string, cursor?: string) => {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `${api}/sync/pull${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    headers: bearer(deviceToken),
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};

describe('create + codes', () => {
  it('codes B01, B02, B03 in order, active, never reused', async () => {
    const { t, c } = await owner('codes');
    const b2 = await c.post('/branches', { nameAr: 'فرع ٢', nameEn: 'Two' });
    expect(b2.statusCode, b2.body).toBe(201);
    expect(json(b2)).toMatchObject({ code: 'B02', isActive: true, version: 1 });
    const b3 = json(await c.post('/branches', { nameAr: 'فرع ٣', nameEn: 'Three' }));
    expect(b3.code).toBe('B03');
    // a removed row keeps its code reserved
    await ctx.db.update(branches).set({ deletedAt: new Date() }).where(eq(branches.id, b3.id));
    const b4 = json(await c.post('/branches', { nameAr: 'فرع ٤', nameEn: 'Four' }));
    expect(b4.code).toBe('B04');
    const list = json(await c.get('/branches')).items;
    expect(list.map((b: { code: string }) => b.code)).toEqual(['B01', 'B02', 'B04']);
    expect(list.every((b: { id: string }) => typeof b.id === 'string')).toBe(true);
    expect(t.branchId).toBe(list[0].id);
  });

  it('fields, validation, client id and 409 id_exists', async () => {
    const { c } = await owner('fields');
    const id = newId();
    const res = await c.post('/branches', {
      id,
      nameAr: 'جدة',
      nameEn: 'Jeddah',
      city: 'جدة',
      buildingNo: '7421',
      postalCode: '23435',
      phone: '0122000000',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(json(res)).toMatchObject({ id, buildingNo: '7421' });
    const again = await c.post('/branches', { id, nameAr: 'x', nameEn: 'x' });
    expect(again.statusCode).toBe(409);
    expect(errOf(again).details).toEqual({ reason: 'id_exists' });
    expect((await c.post('/branches', { nameAr: 'x', nameEn: 'x', phone: '12' })).statusCode).toBe(
      400,
    );
    expect((await c.post('/branches', { nameAr: 'x' })).statusCode).toBe(400);
  });

  it('a tenant-wide admin can create; a cashier token cannot', async () => {
    const { c } = await owner('admin');
    expect((await c.post('/branches', { nameAr: 'x', nameEn: 'x' })).statusCode).toBe(201);
    const nope = await ctx.app.inject({
      method: 'POST',
      url: `${api}/branches`,
      payload: { nameAr: 'x', nameEn: 'x' },
    });
    expect(nope.statusCode).toBe(401);
  });
});

describe('patch', () => {
  let c: Client;
  let b: { id: string; version: number };
  beforeAll(async () => {
    ({ c } = await owner('patch'));
    b = json(await c.post('/branches', { nameAr: 'فرع', nameEn: 'Br' }));
  });

  it('updates fields, bumps the version, clears nullable fields with null', async () => {
    const res = await c.patch(`/branches/${b.id}`, {
      nameEn: 'Renamed',
      phone: '0122000000',
      version: b.version,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(json(res)).toMatchObject({ nameEn: 'Renamed', phone: '0122000000', version: 2 });
    const cleared = await c.patch(`/branches/${b.id}`, { phone: null, version: 2 });
    expect(json(cleared).phone).toBeNull();
    expect(json(cleared).nameEn).toBe('Renamed');
  });

  it('version conflict -> 409 VERSION_CONFLICT { currentVersion }', async () => {
    const res = await c.patch(`/branches/${b.id}`, { nameEn: 'X', version: 1 });
    expect(res.statusCode).toBe(409);
    expect(errOf(res).code).toBe('VERSION_CONFLICT');
    expect(errOf(res).details).toMatchObject({ currentVersion: 3 });
  });

  it('unknown id -> 404', async () => {
    expect((await c.patch(`/branches/${newId()}`, { nameEn: 'X', version: 1 })).statusCode).toBe(
      404,
    );
  });

  it('bumps change_seq: the device of that branch pulls the new address incrementally', async () => {
    const { c: oc } = await owner('pullcr');
    const br = json(await oc.post('/branches', { nameAr: 'فرع', nameEn: 'Br' }));
    const dev = json(await oc.post('/devices', { name: 'D', type: 'pos', branchId: br.id }));
    const first = await pull(dev.deviceToken);
    expect(first.entities.branches).toHaveLength(1);
    expect(first.entities.branches[0].street).toBeNull();
    const quiet = await pull(dev.deviceToken, first.cursor);
    expect(quiet.entities.branches).toHaveLength(0);
    const up = await oc.patch(`/branches/${br.id}`, {
      street: 'شارع الملك',
      version: br.version,
    });
    expect(up.statusCode).toBe(200);
    const next = await pull(dev.deviceToken, first.cursor);
    expect(next.reset).toBe(false);
    expect(next.entities.branches).toHaveLength(1);
    expect(next.entities.branches[0]).toMatchObject({ street: 'شارع الملك', version: 2 });
  });
});

describe('deactivate / reactivate', () => {
  it('the last active branch -> 409 last_branch', async () => {
    const { t, c } = await owner('last');
    const res = await c.patch(`/branches/${t.branchId}`, { isActive: false, version: 1 });
    expect(res.statusCode).toBe(409);
    expect(errOf(res).code).toBe('CONFLICT');
    expect(errOf(res).details).toEqual({ reason: 'last_branch' });
  });

  it('live device / open shift -> 409 has_dependants { devices, shifts }, zero counts omitted', async () => {
    const f = await createFixture(ctx, 'dep');
    const b1 = f.tenant.branchId;
    const b2 = json(await f.A.post('/branches', { nameAr: 'ب', nameEn: 'B2' }));
    expect(b2.code).toBe('B02');
    await openShift(ctx, f);
    const first = await f.A.patch(`/branches/${b1}`, { isActive: false, version: 1 });
    expect(first.statusCode).toBe(409);
    expect(errOf(first).details).toEqual({
      reason: 'has_dependants',
      dependants: { devices: 1, shifts: 1 },
    });
    // revoke the device: only the shift remains
    expect((await f.A.post(`/devices/${f.dev.id}/revoke`)).statusCode).toBe(200);
    const second = await f.A.patch(`/branches/${b1}`, { isActive: false, version: 1 });
    expect(errOf(second).details).toEqual({ reason: 'has_dependants', dependants: { shifts: 1 } });
    await closeShiftRow(ctx, f.shiftId);
    const ok = await f.A.patch(`/branches/${b1}`, { isActive: false, version: 1 });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(json(ok).isActive).toBe(false);

    // inactive stays readable, listed and its history stays
    const list = json(await f.A.get('/branches')).items;
    expect(list).toHaveLength(2);
    expect(list.find((b: { id: string }) => b.id === b1).isActive).toBe(false);
    expect((await f.A.get(`/branches/${b1}`)).statusCode).toBe(200);
    expect((await f.A.get(`/areas?branchId=${b1}`)).statusCode).toBe(200);
    expect((await f.A.get(`/shifts?branchId=${b1}`)).statusCode).toBe(200);

    // inactive as the target of new records -> 400 branch_inactive
    const acc = json(await f.A.get('/accounts?expenseCategory=true')).items[0].id;
    const attempts = [
      f.A.post('/devices', { name: 'N', type: 'pos', branchId: b1 }),
      f.A.post('/users', { nameAr: 'ك', nameEn: 'C', role: 'cashier', pin: '1234', branchId: b1 }),
      f.A.post('/areas', { nameAr: 'م', nameEn: 'A', branchId: b1 }),
      f.A.post('/expenses', {
        branchId: b1,
        expenseDate: '2026-11-01',
        accountId: acc,
        description: 'x',
        total: 1000,
        vatIncluded: false,
        paidFrom: 'cash',
      }),
    ];
    for (const r of await Promise.all(attempts)) {
      expect(r.statusCode, r.body).toBe(400);
      expect(errOf(r).code).toBe('VALIDATION_FAILED');
      expect(errOf(r).details).toEqual([{ path: ['branchId'], message: 'branch_inactive' }]);
    }

    // the default branch skips the inactive one
    expect(json(await f.A.get('/settings')).branch.id).toBe(b2.id);
    const dev = json(await f.A.post('/devices', { name: 'Auto', type: 'pos' }));
    expect(dev.device.branchId).toBe(b2.id);

    // reactivate
    const re = await f.A.patch(`/branches/${b1}`, { isActive: true, version: json(ok).version });
    expect(re.statusCode).toBe(200);
    expect(json(re).isActive).toBe(true);
    expect((await f.A.post('/areas', { nameAr: 'م', nameEn: 'A', branchId: b1 })).statusCode).toBe(
      201,
    );
  });

  it('a user of an inactive branch can not be created by moving into it either', async () => {
    const { t, c } = await owner('move');
    const b2 = json(await c.post('/branches', { nameAr: 'ب', nameEn: 'B2' }));
    expect((await c.patch(`/branches/${b2.id}`, { isActive: false, version: 1 })).statusCode).toBe(
      200,
    );
    const u = await c.patch(`/users/${t.cashierId}`, { branchId: b2.id, version: 1 });
    expect(u.statusCode, u.body).toBe(400);
    expect(errOf(u).details).toEqual([{ path: ['branchId'], message: 'branch_inactive' }]);
  });
});
