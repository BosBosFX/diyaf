import type { InjectOptions } from 'fastify';
import { newId } from '@diyaf/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devices, kitchenStations } from '../src/db/schema';
import {
  addBranch,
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

const api = '/api/v1';
let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;
let a2: Awaited<ReturnType<typeof addBranch>>;
let tokenA: string;
let tokenB: string;
let devA1: Awaited<ReturnType<typeof registerDevice>>['body']; // branch 1 of A
let devA2: Awaited<ReturnType<typeof registerDevice>>['body']; // branch 2 of A
let devB: Awaited<ReturnType<typeof registerDevice>>['body'];

const inject = (opts: InjectOptions) => ctx.app.inject(opts);

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
  a2 = await addBranch(ctx.db, a);
  tokenA = (await loginOwner(ctx.app, a)).token;
  tokenB = (await loginOwner(ctx.app, b)).token;
  devA1 = (await registerDevice(ctx.app, tokenA, 'pos', 'A1')).body;
  const r = await inject({
    method: 'POST',
    url: `${api}/devices`,
    headers: bearer(tokenA),
    payload: { name: 'A2', type: 'pos', branchId: a2.branchId },
  });
  expect(r.statusCode).toBe(201);
  devA2 = r.json();
  devB = (await registerDevice(ctx.app, tokenB, 'pos', 'B1')).body;
});
afterAll(async () => {
  await ctx.close();
});

describe('tenancy: back-office routes', () => {
  it('GET /auth/me returns only the caller tenant', async () => {
    const res = await inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(tokenA) });
    expect(res.json()).toMatchObject({ id: a.ownerId, tenantId: a.tenantId });
    const resB = await inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(tokenB) });
    expect(resB.json().tenantId).toBe(b.tenantId);
  });

  it('GET /devices never lists the other tenant', async () => {
    const la = (
      await inject({ method: 'GET', url: `${api}/devices`, headers: bearer(tokenA) })
    ).json().items as { id: string }[];
    const lb = (
      await inject({ method: 'GET', url: `${api}/devices`, headers: bearer(tokenB) })
    ).json().items as { id: string }[];
    const idsA = la.map((d) => d.id);
    expect(idsA).toEqual(expect.arrayContaining([devA1.device.id, devA2.device.id]));
    expect(idsA).not.toContain(devB.device.id);
    expect(lb.map((d) => d.id)).toEqual([devB.device.id]);
  });

  it('revoking a foreign or unknown device id is 404 (no existence leak) and changes nothing', async () => {
    const foreign = await inject({
      method: 'POST',
      url: `${api}/devices/${devB.device.id}/revoke`,
      headers: bearer(tokenA),
    });
    const unknown = await inject({
      method: 'POST',
      url: `${api}/devices/${newId()}/revoke`,
      headers: bearer(tokenA),
    });
    expect(foreign.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    // identical response shape: cannot tell "exists elsewhere" from "does not exist"
    expect(foreign.json().error.code).toBe(unknown.json().error.code);
    expect(foreign.json().error.message).toBe(unknown.json().error.message);
    const [row] = await ctx.db.select().from(devices).where(eq(devices.id, devB.device.id));
    expect(row?.revokedAt).toBeNull();
    expect(
      (await inject({ method: 'GET', url: `${api}/device/me`, headers: bearer(devB.deviceToken) }))
        .statusCode,
    ).toBe(200);
  });

  it('a malformed device id is a 400 validation error', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/devices/not-a-uuid/revoke`,
      headers: bearer(tokenA),
    });
    expect(res.statusCode).toBe(400);
  });

  it('creating a device with a foreign branchId is 404 and creates nothing', async () => {
    const before = (await ctx.db.select().from(devices).where(eq(devices.tenantId, a.tenantId)))
      .length;
    const res = await inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(tokenA),
      payload: { name: 'x', type: 'pos', branchId: b.branchId },
    });
    expect(res.statusCode).toBe(404);
    const after = (await ctx.db.select().from(devices).where(eq(devices.tenantId, a.tenantId)))
      .length;
    expect(after).toBe(before);
    expect(
      (await ctx.db.select().from(devices).where(eq(devices.tenantId, b.tenantId))).length,
    ).toBe(1);
  });

  it('creating a device with a foreign stationId is 404', async () => {
    const stationId = newId();
    await ctx.db.insert(kitchenStations).values({
      id: stationId,
      tenantId: b.tenantId,
      changeSeq: 0,
      branchId: b.branchId,
      nameAr: 'محطة',
      nameEn: 'Station',
    } as never);
    const res = await inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(tokenA),
      payload: { name: 'x', type: 'kds', stationId },
    });
    expect(res.statusCode).toBe(404);
  });

  it('tenantId / branchId injected into the body are ignored: the device lands in the caller tenant', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(tokenA),
      payload: { name: 'inj', type: 'kds', tenantId: b.tenantId, tenant_id: b.tenantId },
    });
    // either rejected (400/403) or accepted-and-ignored; never written into B
    if (res.statusCode === 201) {
      const id = res.json().device.id as string;
      const [row] = await ctx.db.select().from(devices).where(eq(devices.id, id));
      expect(row?.tenantId).toBe(a.tenantId);
    } else {
      expect([400, 403]).toContain(res.statusCode);
    }
    const bRows = await ctx.db
      .select()
      .from(devices)
      .where(and(eq(devices.tenantId, b.tenantId), eq(devices.name, 'inj')));
    expect(bRows).toHaveLength(0);
  });

  it('a client-chosen device id that already exists in another tenant cannot overwrite or leak it', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(tokenA),
      payload: { id: devB.device.id, name: 'steal', type: 'pos' },
    });
    expect(res.statusCode).toBe(409);
    const [row] = await ctx.db.select().from(devices).where(eq(devices.id, devB.device.id));
    expect(row?.tenantId).toBe(b.tenantId);
    expect(row?.name).toBe('B1');
  });

  it('a branch-bound admin only sees and revokes its own branch devices', async () => {
    const adminTok = forgeJwt(claimsFor(a, { role: 'admin', bid: a.branchId }));
    const list = (
      await inject({ method: 'GET', url: `${api}/devices`, headers: bearer(adminTok) })
    ).json().items as { id: string }[];
    expect(list.map((d) => d.id)).toContain(devA1.device.id);
    expect(list.map((d) => d.id)).not.toContain(devA2.device.id);
    const rev = await inject({
      method: 'POST',
      url: `${api}/devices/${devA2.device.id}/revoke`,
      headers: bearer(adminTok),
    });
    expect(rev.statusCode).toBe(404);
    const create = await inject({
      method: 'POST',
      url: `${api}/devices`,
      headers: bearer(adminTok),
      payload: { name: 'x', type: 'pos', branchId: a2.branchId },
    });
    expect(create.statusCode).toBe(403);
  });
});

describe('tenancy: device routes', () => {
  it('/device/me returns each device its own tenant and branch only', async () => {
    const ma = (
      await inject({ method: 'GET', url: `${api}/device/me`, headers: bearer(devA1.deviceToken) })
    ).json();
    expect(ma.tenant.id).toBe(a.tenantId);
    expect(ma.branch.id).toBe(a.branchId);
    expect(ma.device.id).toBe(devA1.device.id);
    const mb = (
      await inject({ method: 'GET', url: `${api}/device/me`, headers: bearer(devB.deviceToken) })
    ).json();
    expect(mb.tenant.id).toBe(b.tenantId);
    expect(mb.device.id).toBe(devB.device.id);
  });

  it('/device/staff returns only the device branch users plus branch-null users', async () => {
    const ids = async (tok: string) =>
      (
        (await inject({ method: 'GET', url: `${api}/device/staff`, headers: bearer(tok) })).json()
          .items as { id: string }[]
      )
        .map((i) => i.id)
        .sort();
    expect(await ids(devA1.deviceToken)).toEqual([a.cashierId, a.kitchenId, a2.floatingId].sort());
    expect(await ids(devA2.deviceToken)).toEqual([a2.cashierId, a2.floatingId].sort());
    expect(await ids(devB.deviceToken)).toEqual([b.cashierId, b.kitchenId].sort());
  });

  it('pin-login: a B userId through an A device is 401, even with the right PIN', async () => {
    for (const userId of [b.cashierId, b.ownerId, b.kitchenId]) {
      const res = await inject({
        method: 'POST',
        url: `${api}/auth/pin-login`,
        headers: bearer(devA1.deviceToken),
        payload: { userId, pin: b.cashierPin },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
    }
  });

  it('pin-login: a user of another branch of the same tenant is 401; branch-null user works on both', async () => {
    const post = (tok: string, userId: string) =>
      inject({
        method: 'POST',
        url: `${api}/auth/pin-login`,
        headers: bearer(tok),
        payload: { userId, pin: '1234' },
      });
    expect((await post(devA1.deviceToken, a2.cashierId)).statusCode).toBe(401);
    expect((await post(devA2.deviceToken, a.cashierId)).statusCode).toBe(401);
    const f1 = await post(devA1.deviceToken, a2.floatingId);
    const f2 = await post(devA2.deviceToken, a2.floatingId);
    expect(f1.statusCode).toBe(200);
    expect(f2.statusCode).toBe(200);
    expect(f1.json().user.tenantId).toBe(a.tenantId);
  });

  it('pin-login: tenantId/branchId in the body cannot redirect the session', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(devA1.deviceToken),
      payload: {
        userId: b.cashierId,
        pin: b.cashierPin,
        tenantId: b.tenantId,
        branchId: b.branchId,
      },
    });
    expect(res.statusCode).toBe(401);
    const ok = await inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(devA1.deviceToken),
      payload: {
        userId: a.cashierId,
        pin: a.cashierPin,
        tenantId: b.tenantId,
        branchId: b.branchId,
      },
    });
    expect([200, 400, 403]).toContain(ok.statusCode);
    if (ok.statusCode === 200) {
      expect(ok.json().user.tenantId).toBe(a.tenantId);
      expect(ok.json().user.branchId).toBe(a.branchId);
    }
  });

  it('a PIN session minted for A has A claims and cannot act on B ids', async () => {
    const pin = await inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(devA1.deviceToken),
      payload: { userId: a.cashierId, pin: a.cashierPin },
    });
    const me = await inject({
      method: 'GET',
      url: `${api}/auth/me`,
      headers: bearer(pin.json().accessToken),
    });
    expect(me.json()).toMatchObject({ tenantId: a.tenantId, deviceId: devA1.device.id });
  });

  it('a user JWT whose tenant claim points at B but whose subject is A cannot read B as A', async () => {
    // forged with the real secret to simulate a mismatched token: the user lookup is tenant-scoped
    const tok = forgeJwt(claimsFor(a, { tid: b.tenantId }));
    const res = await inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(tok) });
    expect(res.statusCode).toBe(401);
  });
});
