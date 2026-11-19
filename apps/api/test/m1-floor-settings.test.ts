import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { areas, branches, tables, tenants } from '../src/db/schema';
import {
  addBranch,
  claimsFor,
  createTestApp,
  createTestTenant,
  forgeJwt,
  loginOwner,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { client, errOf, json, syncSeq, type Client } from './m1-helpers';

let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;
let a2: Awaited<ReturnType<typeof addBranch>>;
let A: Client;
let B: Client;
let A1: Client; // admin bound to branch 1

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
  a2 = await addBranch(ctx.db, a);
  A = client(ctx.app, (await loginOwner(ctx.app, a)).token);
  B = client(ctx.app, (await loginOwner(ctx.app, b)).token);
  // a branch-bound admin (forged JWT with bid) for scope checks
  A1 = client(ctx.app, forgeJwt(claimsFor(a, { role: 'admin', bid: a.branchId })));
});
afterAll(async () => {
  await ctx.close();
});

describe('areas', () => {
  it('create (default branch), list, get, patch, conflict, delete', async () => {
    const s0 = await syncSeq(ctx.db, a.tenantId);
    const created = await A.post('/areas', { nameAr: 'الصالة', nameEn: 'Hall', sortOrder: 1 });
    expect(created.statusCode).toBe(201);
    const area = json(created);
    expect(area).toMatchObject({ branchId: a.branchId, version: 1 }); // oldest branch = default
    expect(await syncSeq(ctx.db, a.tenantId)).toBe(s0 + 1);
    const [row] = await ctx.db.select().from(areas).where(eq(areas.id, area.id));
    expect(row?.changeSeq).toBe(s0 + 1);

    expect(json(await A.get('/areas')).items.map((x: { id: string }) => x.id)).toContain(area.id);
    expect(json(await A.get(`/areas/${area.id}`)).nameEn).toBe('Hall');
    const p = await A.patch(`/areas/${area.id}`, { version: 1, nameEn: 'Main hall' });
    expect(json(p)).toMatchObject({ nameEn: 'Main hall', version: 2 });
    const stale = await A.patch(`/areas/${area.id}`, { version: 1, nameEn: 'x' });
    expect(errOf(stale)).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 2 },
    });
    expect((await A.del(`/areas/${area.id}`)).statusCode).toBe(204);
    expect((await A.get(`/areas/${area.id}`)).statusCode).toBe(404);
  });

  it('branchId filter/creation, foreign branch 404, branch-bound actor scope', async () => {
    const other = json(
      await A.post('/areas', { nameAr: 'ف٢', nameEn: 'B2 area', branchId: a2.branchId }),
    );
    expect(other.branchId).toBe(a2.branchId);
    expect(json(await A.get('/areas')).items.map((x: { id: string }) => x.id)).not.toContain(
      other.id,
    );
    expect(
      json(await A.get(`/areas?branchId=${a2.branchId}`)).items.map((x: { id: string }) => x.id),
    ).toContain(other.id);

    const foreignBranch = await B.get(`/areas?branchId=${a2.branchId}`);
    expect(foreignBranch.statusCode).toBe(404);
    expect(
      (await B.post('/areas', { nameAr: 'x', nameEn: 'x', branchId: a.branchId })).statusCode,
    ).toBe(404);

    // branch-bound admin
    expect((await A1.get(`/areas?branchId=${a2.branchId}`)).statusCode).toBe(403);
    expect(errOf(await A1.get(`/areas?branchId=${a2.branchId}`)).details).toEqual({
      reason: 'branch_scope',
    });
    expect(
      (await A1.post('/areas', { nameAr: 'x', nameEn: 'x', branchId: a2.branchId })).statusCode,
    ).toBe(403);
    expect((await A1.get(`/areas/${other.id}`)).statusCode).toBe(404);
    expect((await A1.patch(`/areas/${other.id}`, { version: 1, nameEn: 'x' })).statusCode).toBe(
      404,
    );
    expect((await A1.del(`/areas/${other.id}`)).statusCode).toBe(404);
    const mine = await A1.post('/areas', { nameAr: 'م', nameEn: 'Mine' });
    expect(json(mine).branchId).toBe(a.branchId);
  });

  it('delete is blocked by live tables (active or not)', async () => {
    const area = json(await A.post('/areas', { nameAr: 'ص', nameEn: 'Dep' }));
    const t = json(await A.post('/tables', { areaId: area.id, name: 'D1', isActive: false }));
    const res = await A.del(`/areas/${area.id}`);
    expect(res.statusCode).toBe(409);
    expect(errOf(res).details).toEqual({ reason: 'has_dependants', dependants: { tables: 1 } });
    await A.del(`/tables/${t.id}`);
    expect((await A.del(`/areas/${area.id}`)).statusCode).toBe(204);
  });

  it('is tenant-isolated', async () => {
    const area = json(await A.post('/areas', { nameAr: 'خ', nameEn: 'Private' }));
    expect((await B.get(`/areas/${area.id}`)).statusCode).toBe(404);
    expect((await B.patch(`/areas/${area.id}`, { version: 1, nameEn: 'x' })).statusCode).toBe(404);
    expect((await B.del(`/areas/${area.id}`)).statusCode).toBe(404);
  });
});

describe('tables', () => {
  let area: { id: string };
  let areaB2: { id: string };
  beforeAll(async () => {
    area = json(await A.post('/areas', { nameAr: 'طاولات', nameEn: 'Tables area' }));
    areaB2 = json(await A.post('/areas', { nameAr: 'ف٢', nameEn: 'B2', branchId: a2.branchId }));
  });

  it('create (branch from area), list filters, get, patch, conflict, delete', async () => {
    const s0 = await syncSeq(ctx.db, a.tenantId);
    const created = await A.post('/tables', { areaId: area.id, name: 'T1' });
    expect(created.statusCode).toBe(201);
    const t = json(created);
    expect(t).toMatchObject({
      branchId: a.branchId,
      areaId: area.id,
      capacity: 4,
      isActive: true,
      version: 1,
    });
    const [row] = await ctx.db.select().from(tables).where(eq(tables.id, t.id));
    expect(row?.changeSeq).toBe(s0 + 1);

    expect(
      json(await A.get(`/tables?areaId=${area.id}`)).items.map((x: { id: string }) => x.id),
    ).toEqual([t.id]);
    expect(json(await A.get(`/tables?areaId=${newId()}`)).items).toEqual([]);
    expect(json(await A.get(`/tables/${t.id}`)).name).toBe('T1');
    const p = await A.patch(`/tables/${t.id}`, { version: 1, capacity: 6, isActive: false });
    expect(json(p)).toMatchObject({ capacity: 6, isActive: false, version: 2 });
    expect(errOf(await A.patch(`/tables/${t.id}`, { version: 1, capacity: 2 })).code).toBe(
      'VERSION_CONFLICT',
    );
    expect((await A.patch(`/tables/${t.id}`, { version: 2, capacity: 0 })).statusCode).toBe(400);
    expect((await A.del(`/tables/${t.id}`)).statusCode).toBe(204);
    expect((await A.get(`/tables/${t.id}`)).statusCode).toBe(404);
  });

  it('name is unique per branch among live tables (409 duplicate name); freed on delete', async () => {
    const t = json(await A.post('/tables', { areaId: area.id, name: 'U1' }));
    const dup = await A.post('/tables', { areaId: area.id, name: 'U1' });
    expect(dup.statusCode).toBe(409);
    expect(errOf(dup).details).toEqual({ reason: 'duplicate', field: 'name' });
    const t2 = json(await A.post('/tables', { areaId: area.id, name: 'U2' }));
    const dupPatch = await A.patch(`/tables/${t2.id}`, { version: 1, name: 'U1' });
    expect(errOf(dupPatch).details).toEqual({ reason: 'duplicate', field: 'name' });
    // another branch may reuse the name
    expect((await A.post('/tables', { areaId: areaB2.id, name: 'U1' })).statusCode).toBe(201);
    await A.del(`/tables/${t.id}`);
    expect((await A.post('/tables', { areaId: area.id, name: 'U1' })).statusCode).toBe(201);
  });

  it('moving to an area of another branch is 400 area_other_branch; foreign area is 404', async () => {
    const t = json(await A.post('/tables', { areaId: area.id, name: 'M1' }));
    const res = await A.patch(`/tables/${t.id}`, { version: 1, areaId: areaB2.id });
    expect(res.statusCode).toBe(400);
    expect(errOf(res).details).toEqual([{ path: ['areaId'], message: 'area_other_branch' }]);
    const foreignArea = json(await B.post('/areas', { nameAr: 'غ', nameEn: 'Foreign' }));
    expect(
      (await A.patch(`/tables/${t.id}`, { version: 1, areaId: foreignArea.id })).statusCode,
    ).toBe(404);
    expect((await A.post('/tables', { areaId: foreignArea.id, name: 'X' })).statusCode).toBe(404);
    const area2 = json(await A.post('/areas', { nameAr: 'ثان', nameEn: 'Second' }));
    expect(json(await A.patch(`/tables/${t.id}`, { version: 1, areaId: area2.id })).areaId).toBe(
      area2.id,
    );
  });

  it('branch-bound actor: area in another branch is 404; tables of other branches hidden', async () => {
    expect((await A1.post('/tables', { areaId: areaB2.id, name: 'Z' })).statusCode).toBe(404);
    const t2 = json(await A.post('/tables', { areaId: areaB2.id, name: 'OtherBranch' }));
    expect((await A1.get(`/tables/${t2.id}`)).statusCode).toBe(404);
    expect((await A1.patch(`/tables/${t2.id}`, { version: 1, capacity: 3 })).statusCode).toBe(404);
    expect((await A1.del(`/tables/${t2.id}`)).statusCode).toBe(404);
    expect((await A1.get(`/tables?branchId=${a2.branchId}`)).statusCode).toBe(403);
    expect(json(await A1.get('/tables')).items.map((x: { id: string }) => x.id)).not.toContain(
      t2.id,
    );
  });

  it('is tenant-isolated', async () => {
    const t = json(await A.post('/tables', { areaId: area.id, name: 'ISO' }));
    expect((await B.get(`/tables/${t.id}`)).statusCode).toBe(404);
    expect((await B.patch(`/tables/${t.id}`, { version: 1, capacity: 9 })).statusCode).toBe(404);
    expect((await B.del(`/tables/${t.id}`)).statusCode).toBe(404);
    expect(json(await B.get('/tables')).items).toEqual([]);
  });
});

describe('settings', () => {
  it('GET returns tenant + default branch; branchId selects another; foreign branch is 404', async () => {
    const res = await A.get('/settings');
    expect(res.statusCode).toBe(200);
    const s = json(res);
    expect(s.tenant).toMatchObject({
      id: a.tenantId,
      currency: 'SAR',
      timezone: 'Asia/Riyadh',
      version: 1,
    });
    expect(s.branch).toMatchObject({ id: a.branchId, code: 'B01' });
    expect(Object.keys(s.tenant)).not.toContain('slug');
    expect(json(await A.get(`/settings?branchId=${a2.branchId}`)).branch.code).toBe('B02');
    expect((await B.get(`/settings?branchId=${a.branchId}`)).statusCode).toBe(404);
  });

  it('PATCH updates both sections atomically with one change_seq, versions independent', async () => {
    const s0 = await syncSeq(ctx.db, a.tenantId);
    const res = await A.patch('/settings', {
      tenant: {
        version: 1,
        nameEn: 'Alpha',
        vatNumber: '300000000000003',
        discountApprovalBp: 500,
        receiptFooterEn: 'Thanks',
      },
      branch: {
        version: 1,
        city: 'Riyadh',
        postalCode: '12345',
        buildingNo: '1234',
        phone: '+966 500000000',
      },
    });
    expect(res.statusCode).toBe(200);
    const s = json(res);
    expect(s.tenant).toMatchObject({
      nameEn: 'Alpha',
      discountApprovalBp: 500,
      receiptFooterEn: 'Thanks',
      version: 2,
    });
    expect(s.branch).toMatchObject({ city: 'Riyadh', postalCode: '12345', version: 2 });
    expect(await syncSeq(ctx.db, a.tenantId)).toBe(s0 + 1);
    const [t] = await ctx.db.select().from(tenants).where(eq(tenants.id, a.tenantId));
    const [br] = await ctx.db.select().from(branches).where(eq(branches.id, a.branchId));
    expect(t?.changeSeq).toBe(s0 + 1);
    expect(br?.changeSeq).toBe(s0 + 1);
  });

  it('branch-only patch does not touch the tenant row; clearing with null', async () => {
    const before = (await ctx.db.select().from(tenants).where(eq(tenants.id, a.tenantId)))[0]!;
    const cur = json(await A.get('/settings'));
    const res = await A.patch('/settings', {
      branch: { version: cur.branch.version, city: null, street: 'Olaya' },
    });
    expect(res.statusCode).toBe(200);
    expect(json(res).branch).toMatchObject({ city: null, street: 'Olaya' });
    const after = (await ctx.db.select().from(tenants).where(eq(tenants.id, a.tenantId)))[0]!;
    expect(after.version).toBe(before.version);
    expect(after.changeSeq).toBe(before.changeSeq);
  });

  it('stale section -> 409 with section, and nothing is written', async () => {
    const cur = json(await A.get('/settings'));
    const s0 = await syncSeq(ctx.db, a.tenantId);
    const res = await A.patch('/settings', {
      tenant: { version: cur.tenant.version, nameEn: 'ShouldNotApply' },
      branch: { version: cur.branch.version + 5, city: 'Jeddah' },
    });
    expect(res.statusCode).toBe(409);
    expect(errOf(res)).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: cur.branch.version, section: 'branch' },
    });
    const after = json(await A.get('/settings'));
    expect(after.tenant.nameEn).toBe(cur.tenant.nameEn);
    expect(after.tenant.version).toBe(cur.tenant.version);
    expect(await syncSeq(ctx.db, a.tenantId)).toBe(s0);
    const t = await A.patch('/settings', { tenant: { version: 99, nameEn: 'x' } });
    expect(errOf(t).details).toMatchObject({
      section: 'tenant',
      currentVersion: cur.tenant.version,
    });
  });

  it('validation: empty body, bad VAT/postal code, vatNumber cannot be cleared, foreign logo', async () => {
    const cur = json(await A.get('/settings'));
    expect((await A.patch('/settings', {})).statusCode).toBe(400);
    expect(
      (await A.patch('/settings', { tenant: { version: cur.tenant.version, vatNumber: '123' } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await A.patch('/settings', { tenant: { version: cur.tenant.version, vatNumber: null } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await A.patch('/settings', { branch: { version: cur.branch.version, postalCode: '1' } }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await A.patch('/settings', {
          tenant: { version: cur.tenant.version, discountApprovalBp: 20000 },
        })
      ).statusCode,
    ).toBe(400);
    const bad = await A.patch('/settings', {
      tenant: { version: cur.tenant.version, logoUrl: `/uploads/${b.tenantId}/${newId()}.png` },
    });
    expect(bad.statusCode).toBe(400);
    expect(errOf(bad).details).toEqual([{ path: ['logoUrl'], message: 'foreign_upload' }]);
    const own = `/uploads/${a.tenantId}/${newId()}.png`;
    const ok = await A.patch('/settings', {
      tenant: { version: cur.tenant.version, logoUrl: own },
    });
    expect(json(ok).tenant.logoUrl).toBe(own);
    // unknown/non-editable keys are stripped
    const strip = await A.patch('/settings', {
      tenant: {
        version: json(ok).tenant.version,
        slug: 'hack',
        timezone: 'UTC',
        currency: 'USD',
        nameEn: 'Alpha',
      },
    });
    expect(json(strip).tenant).toMatchObject({ timezone: 'Asia/Riyadh', currency: 'SAR' });
    const [t] = await ctx.db.select().from(tenants).where(eq(tenants.id, a.tenantId));
    expect(t?.slug).not.toBe('hack');
  });

  it('branch-bound admin: tenant section 403 tenant_settings, own branch ok, other branch 403', async () => {
    const cur = json(await A.get('/settings'));
    const t = await A1.patch('/settings', { tenant: { version: cur.tenant.version, nameEn: 'x' } });
    expect(t.statusCode).toBe(403);
    expect(errOf(t).details).toEqual({ reason: 'tenant_settings' });
    expect(
      (await A1.patch('/settings', { branch: { version: cur.branch.version, district: 'Malaz' } }))
        .statusCode,
    ).toBe(200);
    expect((await A1.get(`/settings?branchId=${a2.branchId}`)).statusCode).toBe(403);
    expect(
      (
        await A1.patch(`/settings?branchId=${a2.branchId}`, {
          branch: { version: 1, district: 'x' },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('tenant B settings are independent', async () => {
    const s = json(await B.get('/settings'));
    expect(s.tenant.id).toBe(b.tenantId);
    expect(s.tenant.nameEn).not.toBe('Alpha');
  });
});
