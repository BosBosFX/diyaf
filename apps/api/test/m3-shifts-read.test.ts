import { newId, shiftDetailSchema, shiftsPageSchema } from '@diyaf/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addBranch, claimsFor, createTestApp, forgeJwt, type TestCtx } from './helpers';
import { client, errOf, json } from './m1-helpers';
import {
  addPosDevice,
  createFixture,
  makeSettle,
  op,
  openShift,
  pushOps,
  shiftOpenPayload,
  type Fixture,
} from './m2-helpers';
import { makeCash, makeClose } from './m3-helpers';

/* M3.1: GET /shifts and GET /shifts/:id (ARCHITECTURE §12.5). */
let ctx: TestCtx;
let f: Fixture;
let closedId: string;
let openId: string;
let total = 0;
let p2Shift = '';

beforeAll(async () => {
  ctx = await createTestApp();
  f = await createFixture(ctx, 'SR');
  closedId = await openShift(ctx, f);
  const cashIn = makeCash(f, { type: 'in', amount: 3000 });
  const cashOut = makeCash(f, { type: 'out', amount: 1000 });
  const settle = makeSettle(f, { counter: 1 });
  total = settle.order.total;
  await pushOps(ctx.app, f.dev, [
    op('cash_movement', 'create', cashIn),
    op('cash_movement', 'create', cashOut),
    op('order', 'settle', settle),
  ]);
  const closeP = makeClose(f, {
    movements: [cashIn, cashOut],
    orders: [settle.order],
    invoices: [settle.invoice],
    payments: settle.payments,
    counted: 50000 + 3000 - 1000 + total - 200,
  });
  const r = await pushOps(ctx.app, f.dev, [op('shift', 'close', closeP)]);
  expect(r.results[0]?.status).toBe('applied');
  // a second, still open shift on another device
  const p2 = await addPosDevice(f, 'P2');
  p2Shift = newId();
  await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(f, p2Shift))]);
  openId = p2Shift;
});
afterAll(async () => {
  await ctx.close();
});

describe('GET /shifts', () => {
  it('lists the branch shifts newest first with joins and server totals', async () => {
    const res = await f.A.get('/shifts');
    expect(res.statusCode).toBe(200);
    const page = shiftsPageSchema.parse(res.json());
    expect(page.items.map((s) => s.id)).toEqual([openId, closedId]);
    const closed = page.items.find((s) => s.id === closedId)!;
    expect(closed).toMatchObject({
      status: 'closed',
      deviceCode: f.dev.code,
      invoiceCount: 1,
      salesTotal: total,
      closeApprovedBy: f.managerId,
      variance: -200,
    });
    expect(closed.openedByUser).toMatchObject({ id: f.tenant.cashierId, nameEn: 'Cashier' });
    expect(closed.closeApprovedByUser).toMatchObject({ id: f.managerId, nameEn: 'Manager' });
    expect(closed.closedByUser?.id).toBe(f.tenant.cashierId);
    // cash sale applied amount = total (no change), + in - out
    expect(closed.serverExpectedCash).toBe(50000 + total + 3000 - 1000);
    expect(closed).not.toHaveProperty('zSummary');
    const open = page.items.find((s) => s.id === openId)!;
    expect(open).toMatchObject({
      status: 'open',
      closedByUser: null,
      invoiceCount: 0,
      serverExpectedCash: 50000,
    });
  });

  it('filters (status, deviceId, from/to) and keyset pagination', async () => {
    const onlyClosed = shiftsPageSchema.parse((await f.A.get('/shifts?status=closed')).json());
    expect(onlyClosed.items.map((s) => s.id)).toEqual([closedId]);
    const byDev = shiftsPageSchema.parse((await f.A.get(`/shifts?deviceId=${f.dev.id}`)).json());
    expect(byDev.items.map((s) => s.id)).toEqual([closedId]);
    expect(shiftsPageSchema.parse((await f.A.get('/shifts?from=2026-11-20')).json()).items).toEqual(
      [],
    );
    expect(shiftsPageSchema.parse((await f.A.get('/shifts?to=2026-11-18')).json()).items).toEqual(
      [],
    );
    expect(
      shiftsPageSchema.parse((await f.A.get('/shifts?from=2026-11-19&to=2026-11-19')).json()).items,
    ).toHaveLength(2);
    const p1 = shiftsPageSchema.parse((await f.A.get('/shifts?limit=1')).json());
    expect(p1.items).toHaveLength(1);
    expect(p1.nextCursor).toMatch(/^v1:/);
    const p2 = shiftsPageSchema.parse(
      (await f.A.get(`/shifts?limit=1&cursor=${p1.nextCursor}`)).json(),
    );
    expect(p2.items.map((s) => s.id)).toEqual([closedId]);
    expect(p2.nextCursor).toBeNull();
    expect((await f.A.get('/shifts?cursor=garbage')).statusCode).toBe(400);
  });

  it('tenant/branch scoping and auth', async () => {
    const other = await createFixture(ctx, 'SR-other');
    await openShift(ctx, other);
    const theirs = shiftsPageSchema.parse((await other.A.get('/shifts')).json());
    expect(theirs.items.map((s) => s.id)).not.toContain(closedId);
    expect(theirs.items).toHaveLength(1);

    const b2 = await addBranch(ctx.db, f.tenant);
    expect(
      shiftsPageSchema.parse((await f.A.get(`/shifts?branchId=${b2.branchId}`)).json()).items,
    ).toEqual([]);
    expect((await other.A.get(`/shifts?branchId=${f.tenant.branchId}`)).statusCode).toBe(404);
    const A1 = client(
      ctx.app,
      forgeJwt(claimsFor(f.tenant, { role: 'admin', bid: f.tenant.branchId })),
    );
    expect((await A1.get('/shifts')).statusCode).toBe(200);
    const r = await A1.get(`/shifts?branchId=${b2.branchId}`);
    expect(r.statusCode).toBe(403);
    expect(errOf(r).details).toEqual({ reason: 'branch_scope' });
    const A2 = client(ctx.app, forgeJwt(claimsFor(f.tenant, { role: 'admin', bid: b2.branchId })));
    expect((await A2.get(`/shifts/${closedId}`)).statusCode).toBe(404);
    // device token, PIN token and manager are not back office
    expect((await client(ctx.app, f.dev.token).get('/shifts')).statusCode).toBe(403);
    expect(
      (
        await client(ctx.app, forgeJwt(claimsFor(f.tenant, { amr: 'pin', did: f.dev.id }))).get(
          '/shifts',
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (await client(ctx.app, forgeJwt(claimsFor(f.tenant, { role: 'manager' }))).get('/shifts'))
        .statusCode,
    ).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/shifts' })).statusCode).toBe(401);
  });
});

describe('GET /shifts/:id', () => {
  it('closed shift: stored Z, server X report and movements', async () => {
    const res = await f.A.get(`/shifts/${closedId}`);
    expect(res.statusCode).toBe(200);
    const d = shiftDetailSchema.parse(res.json());
    expect(d.shift.id).toBe(closedId);
    expect(d.zReport?.kind).toBe('z');
    expect(d.zReport?.cash.variance).toBe(-200);
    expect(d.serverReport.kind).toBe('x');
    expect(d.serverReport.cash.expected).toBe(d.shift.serverExpectedCash);
    expect(d.serverReport.cash.counted).toBeNull();
    expect(d.serverReport.sales.count).toBe(1);
    expect(d.serverReport.sales.total).toBe(total);
    expect(d.cashMovements.map((m) => [m.type, m.amount])).toEqual([
      ['in', 3000],
      ['out', 1000],
    ]);
    expect(d.cashMovements[1]?.approvedBy).toBe(f.managerId);
  });

  it('open shift: zReport null; unknown and foreign ids are 404; bad id 400', async () => {
    const d = shiftDetailSchema.parse((await f.A.get(`/shifts/${openId}`)).json());
    expect(d.zReport).toBeNull();
    expect(d.serverReport.kind).toBe('x');
    const other = await createFixture(ctx, 'SR-other2');
    expect((await other.A.get(`/shifts/${closedId}`)).statusCode).toBe(404);
    expect((await f.A.get(`/shifts/${newId()}`)).statusCode).toBe(404);
    expect((await f.A.get('/shifts/not-a-uuid')).statusCode).toBe(400);
    expect(json(await f.A.get(`/shifts/${closedId}`)).shift.id).toBe(closedId);
  });
});
