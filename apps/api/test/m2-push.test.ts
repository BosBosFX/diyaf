import { newId } from '@diyaf/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invoiceCounters,
  invoices,
  orderLineModifiers,
  orderLines,
  orders,
  payments,
  shifts,
  syncOps,
  users,
} from '../src/db/schema';
import { DOMAIN_EVENT_CHANNEL, domainEvents, type DomainEvent } from '../src/services/events';
import { bearer, createTestApp, createTestTenant, registerDevice, type TestCtx } from './helpers';
import { api, errOf, json } from './m1-helpers';
import {
  addPosDevice,
  createFixture,
  hashOf,
  makeLine,
  makeOrder,
  makeRefund,
  makeSettle,
  op,
  openShift,
  pushOps,
  pushRaw,
  shiftOpenPayload,
  upsertOp,
  type Fixture,
} from './m2-helpers';

/*
 * M2.3a: POST /sync/push. The posting hook is mocked so a transient failure can be injected
 * mid-op. Shared (recompute, invoice issuing) is real; m2-push-shared.test.ts covers the
 * TOTALS_MISMATCH paths and a sale built entirely with shared code.
 */
const posting = vi.hoisted(() => ({
  postEvent: vi.fn(async (..._a: unknown[]) => ({ status: 'empty' })),
}));
vi.mock('../src/services/posting', () => posting);

/** A connection-level error: the only kind that stops a batch (#77). */
const transient = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });

let ctx: TestCtx;
let f: Fixture;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => {
  posting.postEvent.mockReset();
  posting.postEvent.mockImplementation(async () => ({ status: 'empty' }));
});

/** A fresh fixture (own tenant, device and open shift) per describe keeps tests independent. */
async function fresh(label: string): Promise<Fixture> {
  const fx = await createFixture(ctx, label);
  await openShift(ctx, fx);
  return fx;
}

const orderRow = async (id: string) =>
  (await ctx.db.select().from(orders).where(eq(orders.id, id)))[0];
const lineRows = async (orderId: string) =>
  ctx.db.select().from(orderLines).where(eq(orderLines.orderId, orderId));
const counterRow = async (fx: Fixture) =>
  (await ctx.db.select().from(invoiceCounters).where(eq(invoiceCounters.deviceId, fx.dev.id)))[0];
const invoiceRow = async (id: string) =>
  (await ctx.db.select().from(invoices).where(eq(invoices.id, id)))[0];

describe('envelope and auth', () => {
  beforeAll(async () => {
    f = await createFixture(ctx, 'ENV');
  });

  it('401 without a token, 403 for a user token and for a KDS device', async () => {
    const body = { deviceId: f.dev.id, ops: [op('shift', 'open', shiftOpenPayload(f))] };
    const none = await ctx.app.inject({ method: 'POST', url: `${api}/sync/push`, payload: body });
    expect(none.statusCode).toBe(401);
    const user = await pushRaw(ctx.app, f.ownerToken, body);
    expect(user.statusCode).toBe(403);
    expect(errOf(user).code).toBe('FORBIDDEN');
    const kds = await registerDevice(ctx.app, f.ownerToken, 'kds', 'K1');
    const k = await pushRaw(ctx.app, kds.body.deviceToken, {
      ...body,
      deviceId: kds.body.device.id,
    });
    expect(k.statusCode).toBe(403);
    expect(errOf(k).code).toBe('FORBIDDEN');
  });

  it('deviceId different from the token -> 403 TENANT_MISMATCH and nothing is written', async () => {
    const other = await addPosDevice(f, 'Other');
    const shiftId = newId();
    const res = await pushRaw(ctx.app, f.dev.token, {
      deviceId: other.id,
      ops: [op('shift', 'open', shiftOpenPayload(f, shiftId))],
    });
    expect(res.statusCode).toBe(403);
    expect(errOf(res).code).toBe('TENANT_MISMATCH');
    expect(await ctx.db.select().from(shifts).where(eq(shifts.id, shiftId))).toHaveLength(0);
  });

  it('enforces 1..50 ops, unique opIds and the 1 MiB body limit', async () => {
    const mk = (n: number) =>
      Array.from({ length: n }, () => op('shift', 'open', shiftOpenPayload(f)));
    expect((await pushRaw(ctx.app, f.dev.token, { deviceId: f.dev.id, ops: [] })).statusCode).toBe(
      400,
    );
    const tooMany = await pushRaw(ctx.app, f.dev.token, { deviceId: f.dev.id, ops: mk(51) });
    expect(tooMany.statusCode).toBe(400);
    expect(errOf(tooMany).code).toBe('VALIDATION_FAILED');
    const one = op('shift', 'open', shiftOpenPayload(f));
    const dup = await pushRaw(ctx.app, f.dev.token, { deviceId: f.dev.id, ops: [one, one] });
    expect(dup.statusCode).toBe(400);
    const huge = await pushRaw(ctx.app, f.dev.token, {
      deviceId: f.dev.id,
      ops: [op('shift', 'open', { ...shiftOpenPayload(f), pad: 'x'.repeat(1_100_000) })],
    });
    expect(huge.statusCode).toBe(400);
    expect(errOf(huge).code).toBe('VALIDATION_FAILED');
    // exactly 50 is accepted (49 are rejected/applied individually, none blocks the request)
    const ok = await pushRaw(ctx.app, f.dev.token, { deviceId: f.dev.id, ops: mk(50) });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { results: unknown[] }).results).toHaveLength(50);
  });

  it('one bad op never blocks the batch: validation, unknown and unsupported ops are rejected alone', async () => {
    const fx = await createFixture(ctx, 'BAD');
    const good = op('shift', 'open', shiftOpenPayload(fx));
    const bad = op('shift', 'open', { ...shiftOpenPayload(fx), openingFloat: -5 });
    const unknown = op('widget', 'spin', {});
    const mismatch = op('order', 'open', {});
    const r = await pushOps(ctx.app, fx.dev, [bad, unknown, mismatch, good]);
    expect(r.results.map((x) => x.status)).toEqual(['rejected', 'rejected', 'rejected', 'applied']);
    expect(r.results[0]?.error?.code).toBe('VALIDATION_FAILED');
    expect(r.results[0]?.error?.message).toMatch(/openingFloat/);
    expect(r.results[1]?.error?.code).toBe('UNKNOWN_OP');
    expect(r.results[2]?.error?.code).toBe('UNKNOWN_OP');
  });

  it('shift.close and cash_movement.create are M3 ops: validated, applied (details in m3-push-shifts.test.ts)', async () => {
    const fx = await fresh('M3');
    // an incomplete zSummary fails the shared zod contract, it is no longer UNKNOWN_OP
    const close = op('shift', 'close', {
      id: fx.shiftId,
      closedBy: fx.tenant.cashierId,
      closedAt: new Date().toISOString(),
      expectedCash: 100,
      countedCash: 100,
      variance: 0,
      closeApprovedBy: null,
      zSummary: {},
      version: 2,
    });
    const cash = op('cash_movement', 'create', {
      id: newId(),
      shiftId: fx.shiftId,
      userId: fx.tenant.cashierId,
      type: 'in',
      amount: 100,
      reason: 'float',
      approvedBy: null,
      businessDate: '2026-11-19',
      createdAt: new Date().toISOString(),
    });
    const r = await pushOps(ctx.app, fx.dev, [close, cash]);
    expect(r.results.map((x) => [x.status, x.error?.code])).toEqual([
      ['rejected', 'VALIDATION_FAILED'],
      ['applied', undefined],
    ]);
    const [s] = await ctx.db.select().from(shifts).where(eq(shifts.id, fx.shiftId));
    expect(s?.status).toBe('open');
  });
});

describe('idempotency and shifts', () => {
  it('the same batch twice returns duplicate and writes nothing more', async () => {
    const fx = await createFixture(ctx, 'IDEM');
    const shift = op('shift', 'open', shiftOpenPayload(fx));
    fx.shiftId = (shift.payload as { id: string }).id;
    const o = upsertOp(fx, { lines: [makeLine(fx, newId())] });
    const batch = [shift, o];
    const first = await pushOps(ctx.app, fx.dev, batch);
    expect(first.results.map((r) => r.status)).toEqual(['applied', 'applied']);
    expect(posting.postEvent).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      sourceType: 'shift_open',
      shiftId: fx.shiftId,
    });
    const second = await pushOps(ctx.app, fx.dev, batch);
    expect(second.results.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(await ctx.db.select().from(syncOps).where(eq(syncOps.deviceId, fx.dev.id))).toHaveLength(
      2,
    );
    expect(await ctx.db.select().from(orders).where(eq(orders.deviceId, fx.dev.id))).toHaveLength(
      1,
    );
  });

  it('a rejected op repeated returns the same error', async () => {
    const fx = await fresh('REJ');
    const second = op('shift', 'open', shiftOpenPayload(fx));
    const a = await pushOps(ctx.app, fx.dev, [second]);
    expect(a.results[0]).toMatchObject({
      status: 'rejected',
      error: { code: 'SHIFT_ALREADY_OPEN' },
    });
    const b = await pushOps(ctx.app, fx.dev, [second]);
    expect(b.results[0]).toEqual(a.results[0]);
    const [row] = await ctx.db.select().from(syncOps).where(eq(syncOps.opId, second.opId));
    expect(row).toMatchObject({ status: 'rejected', errorCode: 'SHIFT_ALREADY_OPEN' });
  });

  it('shift.open: one open shift per device; same shift id again is stale; another user is not blocked', async () => {
    const fx = await fresh('SH');
    const again = await pushOps(ctx.app, fx.dev, [
      op('shift', 'open', shiftOpenPayload(fx, fx.shiftId)),
    ]);
    expect(again.results[0]).toMatchObject({ status: 'stale', serverVersion: 1 });
    const other = await pushOps(ctx.app, fx.dev, [
      op('shift', 'open', shiftOpenPayload(fx, newId(), { openedBy: fx.managerId })),
    ]);
    expect(other.results[0]?.error?.code).toBe('SHIFT_ALREADY_OPEN');
    const open = await ctx.db
      .select()
      .from(shifts)
      .where(and(eq(shifts.deviceId, fx.dev.id), eq(shifts.status, 'open')));
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ branchId: fx.tenant.branchId, openingFloat: 50000 });
  });

  it('shift.open rejects a kitchen user and a foreign user (USER_NOT_ALLOWED)', async () => {
    const fx = await createFixture(ctx, 'SHU');
    const foreign = await createTestTenant(ctx.db, 'SHU2');
    const r = await pushOps(ctx.app, fx.dev, [
      op('shift', 'open', shiftOpenPayload(fx, newId(), { openedBy: fx.tenant.kitchenId })),
      op('shift', 'open', shiftOpenPayload(fx, newId(), { openedBy: foreign.cashierId })),
    ]);
    expect(r.results.map((x) => x.error?.code)).toEqual(['USER_NOT_ALLOWED', 'USER_NOT_ALLOWED']);
  });

  it('another device or tenant cannot take over a shift id', async () => {
    const fx = await fresh('SHX');
    const other = await addPosDevice(fx, 'P2');
    const r = await pushOps(ctx.app, other, [
      op('shift', 'open', shiftOpenPayload(fx, fx.shiftId)),
    ]);
    expect(r.results[0]?.error?.code).toBe('DEVICE_MISMATCH');
  });
});

describe('order.upsert', () => {
  it('creates an order with lines and modifiers, tenant/branch/device from the token', async () => {
    const fx = await fresh('UP');
    const line = makeLine(fx, newId());
    const o = makeOrder(fx, { id: line.orderId, lines: [line] });
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'upsert', o)]);
    expect(r.results[0]?.status).toBe('applied');
    const row = await orderRow(o.order.id);
    expect(row).toMatchObject({
      tenantId: fx.tenant.tenantId,
      branchId: fx.tenant.branchId,
      deviceId: fx.dev.id,
      status: 'open',
      version: 1,
      total: o.order.total,
    });
    const lines = await lineRows(o.order.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kitchenStatus: 'pending', tenantId: fx.tenant.tenantId });
    expect(
      await ctx.db
        .select()
        .from(orderLineModifiers)
        .where(eq(orderLineModifiers.orderLineId, line.id)),
    ).toHaveLength(1);
  });

  it('stale: a version not above the stored one changes nothing and returns serverVersion', async () => {
    const fx = await fresh('STALE');
    const id = newId();
    const l1 = makeLine(fx, id, { qty: 1 });
    await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, { id, lines: [l1], version: 1 }),
      upsertOp(fx, {
        id,
        lines: [{ ...l1, ...makeLine(fx, id, { id: l1.id, qty: 3 }) }],
        version: 2,
      }),
    ]);
    expect((await orderRow(id))?.version).toBe(2);
    const stale = await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, { id, lines: [makeLine(fx, id, { id: l1.id, qty: 5 })], version: 2 }),
      upsertOp(fx, { id, lines: [makeLine(fx, id, { id: l1.id, qty: 5 })], version: 1 }),
    ]);
    expect(stale.results.map((x) => [x.status, x.serverVersion])).toEqual([
      ['stale', 2],
      ['stale', 2],
    ]);
    expect((await lineRows(id))[0]?.qty).toBe(3);
    // stale ops are recorded: a replay is a duplicate
    const replay = await pushOps(ctx.app, fx.dev, [
      { ...op('order', 'upsert', {}), opId: stale.results[0]?.opId as string },
    ]);
    expect(replay.results[0]?.status).toBe('duplicate');
  });

  it('lines missing from the snapshot are soft-deleted before inserts (live line_no unique)', async () => {
    const fx = await fresh('DEL');
    const id = newId();
    const a = makeLine(fx, id, { lineNo: 1 });
    const b = makeLine(fx, id, { lineNo: 2 });
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [a, b], version: 1 })]);
    // drop `b`, add `c` which reuses line_no 2
    const c = makeLine(fx, id, { lineNo: 2 });
    const r = await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [a, c], version: 2 })]);
    expect(r.results[0]?.status).toBe('applied');
    const all = await lineRows(id);
    expect(all).toHaveLength(3);
    const live = all.filter((l) => l.deletedAt === null).map((l) => l.id);
    expect(live.sort()).toEqual([a.id, c.id].sort());
    expect(all.find((l) => l.id === b.id)?.deletedAt).not.toBeNull();
    // its modifiers are not re-parented: an edited line keeps exactly the snapshot's modifiers
    const a2 = {
      ...a,
      modifiers: [],
      modifiersUnitTotal: 0,
      gross: 3000,
      total: 3000,
      vat: 391,
      net: 2609,
    };
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [a2, c], version: 3 })]);
    const liveMods = await ctx.db
      .select()
      .from(orderLineModifiers)
      .where(and(eq(orderLineModifiers.orderLineId, a.id), isNull(orderLineModifiers.deletedAt)));
    expect(liveMods).toHaveLength(0);
  });

  it('kitchen status is server-owned: only pending -> new on send; a device cannot override', async () => {
    const fx = await fresh('KS');
    const id = newId();
    const pending = makeLine(fx, id, { lineNo: 1 });
    // a device claiming `ready` on a brand-new sent line: stored as `new`, preparing/ready dropped
    const liar = makeLine(fx, id, {
      lineNo: 2,
      sent: true,
      over: {
        kitchenStatus: 'ready',
        readyAt: new Date().toISOString(),
        preparingAt: new Date().toISOString(),
      },
    });
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [pending, liar], version: 1 })]);
    let rows = await lineRows(id);
    expect(rows.find((l) => l.id === pending.id)?.kitchenStatus).toBe('pending');
    expect(rows.find((l) => l.id === liar.id)).toMatchObject({
      kitchenStatus: 'new',
      preparingAt: null,
      readyAt: null,
    });
    // send the pending line: pending -> new
    const sent = { ...pending, sentAt: new Date().toISOString(), kitchenStatus: 'new' as const };
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [sent, liar], version: 2 })]);
    rows = await lineRows(id);
    expect(rows.find((l) => l.id === pending.id)).toMatchObject({ kitchenStatus: 'new' });
    expect(rows.find((l) => l.id === pending.id)?.sentAt).not.toBeNull();
    // KDS (server) moves it on; later device snapshots must never move it back or forward
    await ctx.db
      .update(orderLines)
      .set({ kitchenStatus: 'preparing', preparingAt: new Date() })
      .where(eq(orderLines.id, sent.id));
    await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, {
        id,
        lines: [{ ...sent, kitchenStatus: 'ready', readyAt: new Date().toISOString() }, liar],
        version: 3,
      }),
    ]);
    rows = await lineRows(id);
    expect(rows.find((l) => l.id === sent.id)).toMatchObject({
      kitchenStatus: 'preparing',
      readyAt: null,
    });
    expect(rows.find((l) => l.id === sent.id)?.preparingAt).not.toBeNull();
  });

  it('a dine_in order without a table is rejected; with a table it is applied', async () => {
    const fx = await fresh('DINE');
    const id = newId();
    const line = makeLine(fx, id);
    const noTable = await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, { id, lines: [line], over: { type: 'dine_in', tableId: null, guests: 2 } }),
    ]);
    expect(noTable.results[0]).toMatchObject({
      status: 'rejected',
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(noTable.results[0]?.error?.message).toMatch(/table_required/);
    expect(await orderRow(id)).toBeUndefined();
    const ok = await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, {
        id,
        lines: [line],
        over: { type: 'dine_in', tableId: fx.tableId, guests: 2 },
      }),
    ]);
    expect(ok.results[0]?.status).toBe('applied');
    expect((await orderRow(id))?.tableId).toBe(fx.tableId);
  });

  it('a paid/cancelled/refunded order refuses further upserts (INVALID_TRANSITION)', async () => {
    const fx = await fresh('TERM');
    const settled = makeSettle(fx, { counter: 1 });
    const s = await pushOps(ctx.app, fx.dev, [op('order', 'settle', settled)]);
    expect(s.results[0]?.status).toBe('applied');
    const line = makeLine(fx, settled.order.id, { lineNo: 9 });
    const r = await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, { id: settled.order.id, lines: [line], version: 5 }),
    ]);
    expect(r.results[0]).toMatchObject({
      status: 'rejected',
      error: { code: 'INVALID_TRANSITION' },
    });
    expect((await orderRow(settled.order.id))?.status).toBe('paid');
  });

  it('cancel after a kitchen send needs a live, active approver (decision #61)', async () => {
    const fx = await fresh('CAN');
    const id = newId();
    const line = makeLine(fx, id, { sent: true });
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [line], version: 1 })]);
    const cancel = (approver: string, version: number) =>
      upsertOp(fx, {
        id,
        lines: [line],
        version,
        status: 'cancelled',
        over: {
          status: 'cancelled',
          cancelledAt: new Date().toISOString(),
          cancelReason: 'guest left',
          cancelApprovedBy: approver,
          sentAt: new Date().toISOString(),
        },
      });
    const byCashier = await pushOps(ctx.app, fx.dev, [cancel(fx.tenant.cashierId, 2)]);
    expect(byCashier.results[0]?.error?.code).toBe('USER_NOT_ALLOWED');
    const gone = newId();
    await ctx.db.insert(users).values({
      id: gone,
      tenantId: fx.tenant.tenantId,
      changeSeq: 0,
      branchId: fx.tenant.branchId,
      nameAr: 'م',
      nameEn: 'Gone',
      role: 'manager',
      isActive: false,
    });
    const byInactive = await pushOps(ctx.app, fx.dev, [cancel(gone, 3)]);
    expect(byInactive.results[0]?.error?.code).toBe('USER_NOT_ALLOWED');
    const ok = await pushOps(ctx.app, fx.dev, [cancel(fx.managerId, 4)]);
    expect(ok.results[0]?.status).toBe('applied');
    expect(await orderRow(id)).toMatchObject({
      status: 'cancelled',
      cancelApprovedBy: fx.managerId,
    });
  });
});

describe('ownership checks', () => {
  let other: Fixture;
  beforeAll(async () => {
    f = await fresh('OWN');
    other = await createFixture(ctx, 'OWN-B');
    await openShift(ctx, other);
  });

  const expectReject = async (
    over: Parameters<typeof upsertOp>[1],
    code: string,
    opts: { fx?: Fixture } = {},
  ) => {
    const fx = opts.fx ?? f;
    const r = await pushOps(ctx.app, fx.dev, [upsertOp(fx, over)]);
    expect(r.results[0], JSON.stringify(r.results[0])).toMatchObject({
      status: 'rejected',
      error: { code },
    });
    return r;
  };

  it('a foreign item, modifier or group is NOT_FOUND', async () => {
    const id = newId();
    await expectReject({ id, lines: [makeLine(f, id, { itemId: other.itemId })] }, 'NOT_FOUND');
    const line = makeLine(f, id);
    await expectReject(
      {
        id,
        lines: [
          {
            ...line,
            modifiers: line.modifiers.map((m) => ({ ...m, modifierId: other.modifierId })),
          },
        ],
      },
      'NOT_FOUND',
    );
    await expectReject(
      {
        id,
        lines: [
          { ...line, modifiers: line.modifiers.map((m) => ({ ...m, groupId: other.groupId })) },
        ],
      },
      'NOT_FOUND',
    );
    expect(await orderRow(id)).toBeUndefined();
  });

  it('a foreign table is NOT_FOUND; a soft-deleted own table and item are still accepted', async () => {
    const id = newId();
    await expectReject(
      {
        id,
        lines: [makeLine(f, id)],
        over: { type: 'dine_in', tableId: other.tableId, guests: 1 },
      },
      'NOT_FOUND',
    );
    // soft-deleted catalog rows stay valid for orders taken offline
    const t2 = json(
      await f.A.post('/tables', {
        areaId: json(await f.A.get('/areas')).items[0].id,
        name: 'T9',
      }),
    );
    const item2 = json(
      await f.A.post('/items', {
        categoryId: json(await f.A.get('/categories')).items[0].id,
        nameAr: 'ص',
        nameEn: 'Gone item',
        price: 1500,
      }),
    );
    await f.A.del(`/tables/${t2.id}`);
    await f.A.del(`/items/${item2.id}`);
    const id2 = newId();
    const r = await pushOps(ctx.app, f.dev, [
      upsertOp(f, {
        id: id2,
        lines: [makeLine(f, id2, { itemId: item2.id })],
        over: { type: 'dine_in', tableId: t2.id, guests: 1 },
      }),
    ]);
    expect(r.results[0]?.status).toBe('applied');
  });

  it('a foreign user is USER_NOT_ALLOWED; a cashier as discount approver is rejected, a manager accepted', async () => {
    const id = newId();
    await expectReject(
      { id, lines: [makeLine(f, id)], over: { createdBy: other.tenant.cashierId } },
      'USER_NOT_ALLOWED',
    );
    const disc = { id, lines: [makeLine(f, id, { orderDiscountShare: 100 })] };
    await expectReject(
      { ...disc, over: { discountApprovedBy: f.tenant.cashierId } },
      'USER_NOT_ALLOWED',
    );
    await expectReject(
      { ...disc, over: { discountApprovedBy: other.managerId } },
      'USER_NOT_ALLOWED',
    );
    const ok = await pushOps(ctx.app, f.dev, [
      upsertOp(f, { ...disc, over: { discountApprovedBy: f.managerId } }),
    ]);
    expect(ok.results[0]?.status).toBe('applied');
    expect((await orderRow(id))?.discountApprovedBy).toBe(f.managerId);
  });

  it('a user of another branch is USER_NOT_ALLOWED, a branch-less manager is accepted', async () => {
    const otherBranchUser = newId();
    const floating = newId();
    const { branches } = await import('../src/db/schema');
    const b2 = newId();
    await ctx.db.insert(branches).values({
      id: b2,
      tenantId: f.tenant.tenantId,
      changeSeq: 0,
      code: 'B09',
      nameAr: 'ف',
      nameEn: 'B9',
    });
    await ctx.db.insert(users).values([
      {
        id: otherBranchUser,
        tenantId: f.tenant.tenantId,
        changeSeq: 0,
        branchId: b2,
        nameAr: 'ك',
        nameEn: 'X',
        role: 'cashier',
      },
      {
        id: floating,
        tenantId: f.tenant.tenantId,
        changeSeq: 0,
        branchId: null,
        nameAr: 'ك',
        nameEn: 'F',
        role: 'cashier',
      },
    ]);
    const id = newId();
    await expectReject(
      { id, lines: [makeLine(f, id)], over: { createdBy: otherBranchUser } },
      'USER_NOT_ALLOWED',
    );
    const ok = await pushOps(ctx.app, f.dev, [
      upsertOp(f, { id, lines: [makeLine(f, id)], over: { createdBy: floating } }),
    ]);
    expect(ok.results[0]?.status).toBe('applied');
  });

  it("a foreign shift is NOT_FOUND, another device's shift DEVICE_MISMATCH, a closed shift SHIFT_NOT_OPEN", async () => {
    const id = newId();
    await expectReject({ id, lines: [makeLine(f, id)], shiftId: other.shiftId }, 'NOT_FOUND');
    const p2 = await addPosDevice(f, 'P2');
    const sid = newId();
    const opened = await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(f, sid))]);
    expect(opened.results[0]?.status).toBe('applied');
    await expectReject({ id, lines: [makeLine(f, id)], shiftId: sid }, 'DEVICE_MISMATCH');
    // closed shift (M3 closes them through the API; flip the row here)
    const fx = await fresh('OWN-C');
    await ctx.db
      .update(shifts)
      .set({ status: 'closed', closedAt: new Date() })
      .where(eq(shifts.id, fx.shiftId));
    const id3 = newId();
    await expectReject({ id: id3, lines: [makeLine(fx, id3)] }, 'SHIFT_NOT_OPEN', { fx });
  });

  it("payload branch/device other than the token -> DEVICE_MISMATCH; another device's order too", async () => {
    const id = newId();
    await expectReject(
      { id, lines: [makeLine(f, id)], over: { deviceId: newId() } },
      'DEVICE_MISMATCH',
    );
    await expectReject(
      { id, lines: [makeLine(f, id)], over: { branchId: newId() } },
      'VALIDATION_FAILED', // lines carry the real branch: zod line_branch_mismatch
    );
    const mine = newId();
    await pushOps(ctx.app, f.dev, [
      upsertOp(f, { id: mine, lines: [makeLine(f, mine)], version: 1 }),
    ]);
    const p2 = await addPosDevice(f, 'P3');
    const sid = newId();
    await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(f, sid))]);
    const fx2: Fixture = { ...f, dev: p2, shiftId: sid };
    const r = await pushOps(ctx.app, p2, [
      upsertOp(fx2, { id: mine, lines: [makeLine(fx2, mine)], version: 9 }),
    ]);
    expect(r.results[0]?.error?.code).toBe('DEVICE_MISMATCH');
    expect((await orderRow(mine))?.version).toBe(1);
  });
});

describe('order.settle', () => {
  it('applies order, payments and the simplified invoice atomically, advances the chain', async () => {
    const fx = await fresh('SET');
    const s = makeSettle(fx, { counter: 1 });
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    expect(r.results[0]?.status).toBe('applied');
    expect(await orderRow(s.order.id)).toMatchObject({
      status: 'paid',
      version: 2,
      total: s.order.total,
    });
    expect(await invoiceRow(s.invoice.id)).toMatchObject({
      type: 'simplified',
      chainOk: true,
      counter: 1,
      invoiceNumber: `${fx.dev.code}-000001`,
      issuedAt: new Date(s.invoice.issuedAt),
    });
    const pays = await ctx.db.select().from(payments).where(eq(payments.orderId, s.order.id));
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({
      kind: 'payment',
      invoiceId: s.invoice.id,
      amount: s.order.total,
    });
    expect(await counterRow(fx)).toMatchObject({
      lastCounter: 1,
      lastHash: s.invoice.hash,
      lastInvoiceId: s.invoice.id,
    });
    expect(posting.postEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tenantId: fx.tenant.tenantId, branchId: fx.tenant.branchId }),
      { sourceType: 'sale', invoiceId: s.invoice.id },
    );
    // lines that were sent in the settle are on the kitchen queue
    expect((await lineRows(s.order.id))[0]?.kitchenStatus).toBe('new');
  });

  it('settle over an existing open order overwrites it; replay with a new op id is stale', async () => {
    const fx = await fresh('SET2');
    const id = newId();
    const line = makeLine(fx, id);
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [line], version: 1 })]);
    const s = makeSettle(fx, { orderId: id, lines: [line], counter: 1, version: 2 });
    expect((await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)])).results[0]?.status).toBe(
      'applied',
    );
    const again = await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    expect(again.results[0]).toMatchObject({ status: 'stale', serverVersion: 2 });
    expect(await ctx.db.select().from(invoices).where(eq(invoices.orderId, id))).toHaveLength(1);
    expect(await ctx.db.select().from(payments).where(eq(payments.orderId, id))).toHaveLength(1);
  });

  it('settle of a paid order with another invoice, and of a cancelled order, is INVALID_TRANSITION', async () => {
    const fx = await fresh('SET3');
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const second = makeSettle(fx, { orderId: s.order.id, lines: s.lines, counter: 2 });
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', second)]);
    expect(r.results[0]?.error?.code).toBe('INVALID_TRANSITION');
    expect((await counterRow(fx))?.lastCounter).toBe(1);
  });

  it('forced failure mid-op rolls back every row; the batch stops, later ops are not_processed', async () => {
    const fx = await fresh('ATOM');
    const ok = upsertOp(fx, { lines: [makeLine(fx, newId())] });
    const s = makeSettle(fx, { counter: 1 });
    const after = upsertOp(fx, { lines: [makeLine(fx, newId())] });
    // the hook runs AFTER order, invoice, payments and the counter were written
    posting.postEvent.mockRejectedValueOnce(transient());
    const r = await pushOps(ctx.app, fx.dev, [ok, op('order', 'settle', s), after]);
    expect(r.results.map((x) => x.status)).toEqual(['applied', 'not_processed', 'not_processed']);
    expect(await orderRow(s.order.id)).toBeUndefined();
    expect(await lineRows(s.order.id)).toHaveLength(0);
    expect(await invoiceRow(s.invoice.id)).toBeUndefined();
    expect(
      await ctx.db.select().from(payments).where(eq(payments.orderId, s.order.id)),
    ).toHaveLength(0);
    expect((await counterRow(fx))?.lastCounter).toBe(0);
    expect(await ctx.db.select().from(syncOps).where(eq(syncOps.opId, s.invoice.id))).toHaveLength(
      0,
    );
    // not_processed ops are not recorded: the retry applies them
    const retry = await pushOps(
      ctx.app,
      fx.dev,
      [ok, op('order', 'settle', s), after].map((o, i) =>
        i === 1 ? { ...o, opId: r.results[1]!.opId } : o,
      ),
    );
    expect(retry.results.map((x) => x.status)).toEqual(['duplicate', 'applied', 'applied']);
    expect((await counterRow(fx))?.lastCounter).toBe(1);
  });

  it('nothing processed (first op transient) -> still HTTP 200, all not_processed (#78)', async () => {
    const fx = await fresh('T500');
    const s = makeSettle(fx, { counter: 1 });
    posting.postEvent.mockRejectedValueOnce(transient());
    const res = await pushRaw(ctx.app, fx.dev.token, {
      deviceId: fx.dev.id,
      ops: [op('order', 'settle', s)],
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { results: { status: string }[] }).results.map((r) => r.status)).toEqual([
      'not_processed',
    ]);
    expect(await orderRow(s.order.id)).toBeUndefined();
  });

  it('a settle with a foreign user (receivedBy) or closed shift is rejected and writes nothing', async () => {
    const fx = await fresh('SETR');
    const foreign = await createTestTenant(ctx.db, 'SETR2');
    const s = makeSettle(fx, { counter: 1 });
    s.invoice.receivedBy = foreign.cashierId;
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    expect(r.results[0]?.error?.code).toBe('USER_NOT_ALLOWED');
    expect(await orderRow(s.order.id)).toBeUndefined();
    expect((await counterRow(fx))?.lastCounter ?? 0).toBe(0);
  });
});

describe('invoice chain', () => {
  it('a gap sets chain_ok=false, is still accepted and the mirror advances to max(counter)', async () => {
    const fx = await fresh('CH');
    const i1 = makeSettle(fx, { counter: 1 });
    const i3 = makeSettle(fx, { counter: 3, inv: { previousHash: hashOf(2) } });
    const r = await pushOps(ctx.app, fx.dev, [
      op('order', 'settle', i1),
      op('order', 'settle', i3),
    ]);
    expect(r.results.map((x) => x.status)).toEqual(['applied', 'applied']);
    expect((await invoiceRow(i1.invoice.id))?.chainOk).toBe(true);
    expect((await invoiceRow(i3.invoice.id))?.chainOk).toBe(false);
    expect(await counterRow(fx)).toMatchObject({ lastCounter: 3, lastHash: i3.invoice.hash });
    // the missing #2 arrives late: accepted, flagged, never moves the mirror back
    const i2 = makeSettle(fx, { counter: 2 });
    const late = await pushOps(ctx.app, fx.dev, [op('order', 'settle', i2)]);
    expect(late.results[0]?.status).toBe('applied');
    expect((await invoiceRow(i2.invoice.id))?.chainOk).toBe(false);
    expect(await counterRow(fx)).toMatchObject({ lastCounter: 3, lastHash: i3.invoice.hash });
    // visible in the back office
    const bad = json(await fx.A.get('/invoices?chainOk=false'));
    expect(bad.items.map((i: { id: string }) => i.id).sort()).toEqual(
      [i2.invoice.id, i3.invoice.id].sort(),
    );
    expect(bad.items.every((i: { chainOk: boolean }) => i.chainOk === false)).toBe(true);
  });

  it('a wrong previous hash with the right counter is chain_ok=false but accepted', async () => {
    const fx = await fresh('CH2');
    const s = makeSettle(fx, { counter: 1, inv: { previousHash: hashOf(77) } });
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    expect(r.results[0]?.status).toBe('applied');
    expect((await invoiceRow(s.invoice.id))?.chainOk).toBe(false);
    expect((await counterRow(fx))?.lastCounter).toBe(1);
  });

  it('a counter or number already used by another invoice is INVOICE_CONFLICT', async () => {
    const fx = await fresh('CH3');
    const first = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', first)]);
    const sameCounter = makeSettle(fx, { counter: 1, inv: { number: undefined } });
    const r1 = await pushOps(ctx.app, fx.dev, [op('order', 'settle', sameCounter)]);
    expect(r1.results[0]?.error?.code).toBe('INVOICE_CONFLICT');
    // another device claiming this device's invoice number (decision #82)
    const p2 = await addPosDevice(fx, 'P2');
    const sid = newId();
    await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(fx, sid))]);
    const fx2: Fixture = { ...fx, dev: p2, shiftId: sid };
    const sameNumber = makeSettle(fx2, { counter: 1, inv: { number: `${fx.dev.code}-000001` } });
    const r2 = await pushOps(ctx.app, p2, [op('order', 'settle', sameNumber)]);
    expect(r2.results[0]?.error?.code).toBe('INVOICE_NUMBER_MISMATCH');
    expect(await orderRow(sameCounter.order.id)).toBeUndefined();
    expect(await orderRow(sameNumber.order.id)).toBeUndefined();
    // an invoice id that already exists for another order
    const stolen = makeSettle(fx, { counter: 5, inv: { id: first.invoice.id } });
    const r3 = await pushOps(ctx.app, fx.dev, [op('order', 'settle', stolen)]);
    expect(r3.results[0]?.error?.code).toBe('INVOICE_CONFLICT');
  });

  it('each device has its own chain', async () => {
    const fx = await fresh('CH4');
    const p2 = await addPosDevice(fx, 'P2');
    const sid = newId();
    await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(fx, sid))]);
    const fx2: Fixture = { ...fx, dev: p2, shiftId: sid };
    const a = makeSettle(fx, { counter: 1 });
    const b = makeSettle(fx2, { counter: 1 });
    const r1 = await pushOps(ctx.app, fx.dev, [op('order', 'settle', a)]);
    const r2 = await pushOps(ctx.app, p2, [op('order', 'settle', b)]);
    expect([r1.results[0]?.status, r2.results[0]?.status]).toEqual(['applied', 'applied']);
    expect((await invoiceRow(b.invoice.id))?.chainOk).toBe(true);
  });
});

describe('order.refund (credit note)', () => {
  it('issues the credit note, refunds the payments and moves the order to refunded', async () => {
    const fx = await fresh('RF');
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const refund = makeRefund(fx, s, 2);
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);
    expect(r.results[0]?.status, JSON.stringify(r.results[0])).toBe('applied');
    expect(await orderRow(s.order.id)).toMatchObject({ status: 'refunded', version: 3 });
    expect(await invoiceRow(refund.invoice.id)).toMatchObject({
      type: 'credit_note',
      originalInvoiceId: s.invoice.id,
      approvedBy: fx.managerId,
      chainOk: true,
      counter: 2,
      total: s.order.total,
    });
    const pays = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, refund.invoice.id));
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ kind: 'refund', amount: s.order.total, tendered: null });
    expect((await counterRow(fx))?.lastCounter).toBe(2);
    expect(posting.postEvent).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ tenantId: fx.tenant.tenantId }),
      { sourceType: 'refund', invoiceId: refund.invoice.id },
    );
    // replay with a new op id is stale; a second credit note for the same invoice is refused
    const again = await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);
    expect(again.results[0]?.status).toBe('stale');
    const second = makeRefund(fx, s, 3, { previousHash: hashOf(2) });
    const r2 = await pushOps(ctx.app, fx.dev, [op('order', 'refund', second)]);
    expect(r2.results[0]?.error?.code).toBe('INVALID_TRANSITION');
    // admin detail shows both documents and the related link
    const detail = json(await fx.A.get(`/invoices/${refund.invoice.id}`));
    expect(detail.related.id).toBe(s.invoice.id);
    expect(detail.payments).toHaveLength(1);
    expect(json(await fx.A.get(`/orders/${s.order.id}`)).invoices).toHaveLength(2);
  });

  it('rejects: unpaid order, cashier approver, wrong totals, unknown original, no open shift', async () => {
    const fx = await fresh('RF2');
    const s = makeSettle(fx, { counter: 1 });
    // not settled yet: unknown order
    const early = makeRefund(fx, s, 2);
    expect(
      (await pushOps(ctx.app, fx.dev, [op('order', 'refund', early)])).results[0]?.error?.code,
    ).toBe('NOT_FOUND');
    // an open (unpaid) order
    const id = newId();
    const line = makeLine(fx, id);
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [line], version: 1 })]);
    const open = makeSettle(fx, { orderId: id, lines: [line], counter: 1 });
    const unpaid = makeRefund(fx, open, 2);
    expect(
      (await pushOps(ctx.app, fx.dev, [op('order', 'refund', unpaid)])).results[0]?.error?.code,
    ).toBe('INVALID_TRANSITION');

    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const foreignMgr = await createTestTenant(ctx.db, 'RFX');
    const byCashier = makeRefund(fx, s, 2, { approvedBy: foreignMgr.ownerId });
    expect(
      (await pushOps(ctx.app, fx.dev, [op('order', 'refund', byCashier)])).results[0]?.error?.code,
    ).toBe('USER_NOT_ALLOWED');
    const wrongTotals = makeRefund(fx, s, 2);
    wrongTotals.invoice = {
      ...wrongTotals.invoice,
      grossTotal: s.order.grossTotal + 100,
      total: s.order.total + 100,
      netTotal: s.order.netTotal + 100,
    };
    wrongTotals.payments = [{ ...wrongTotals.payments[0]!, amount: s.order.total + 100 }];
    expect(
      (await pushOps(ctx.app, fx.dev, [op('order', 'refund', wrongTotals)])).results[0]?.error
        ?.code,
    ).toBe('VALIDATION_FAILED');
    const noOriginal = makeRefund(fx, s, 2, { originalInvoiceId: newId() });
    expect(
      (await pushOps(ctx.app, fx.dev, [op('order', 'refund', noOriginal)])).results[0]?.error?.code,
    ).toBe('NOT_FOUND');
    expect((await orderRow(s.order.id))?.status).toBe('paid');
    expect((await counterRow(fx))?.lastCounter).toBe(1);

    // a credit note for an unknown shift is NOT_FOUND; one for a closed shift of this device is
    // accepted with SHIFT_CLOSED_LATE (decision #91, see m3-push-shifts.test.ts)
    const unknownShift = makeRefund(fx, s, 2, { shiftId: newId() });
    expect(
      (await pushOps(ctx.app, fx.dev, [op('order', 'refund', unknownShift)])).results[0]?.error
        ?.code,
    ).toBe('NOT_FOUND');
    await ctx.db
      .update(shifts)
      .set({ status: 'closed', closedAt: new Date() })
      .where(eq(shifts.id, fx.shiftId));
    const closed = makeRefund(fx, s, 2);
    const late = await pushOps(ctx.app, fx.dev, [op('order', 'refund', closed)]);
    expect(late.results[0]?.status).toBe('applied');
  });

  it('the credit note may be issued in a later shift than the sale', async () => {
    const fx = await fresh('RF3');
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    await ctx.db
      .update(shifts)
      .set({ status: 'closed', closedAt: new Date() })
      .where(eq(shifts.id, fx.shiftId));
    const sid = await openShift(ctx, fx);
    const refund = makeRefund(fx, s, 2, { shiftId: sid });
    refund.payments = refund.payments.map((p) => ({ ...p, shiftId: sid }));
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);
    expect(r.results[0]?.status, JSON.stringify(r.results[0])).toBe('applied');
    expect((await invoiceRow(refund.invoice.id))?.shiftId).toBe(sid);
  });
});

describe('pending ops header', () => {
  it('push stores header minus settled ops; pull stores the header; junk is ignored; admin list exposes it', async () => {
    const fx = await createFixture(ctx, 'PEND');
    const list = async () =>
      (
        json(await fx.A.get('/devices')).items as {
          id: string;
          pendingOps: number | null;
          pendingReportedAt: string | null;
        }[]
      ).find((d) => d.id === fx.dev.id)!;
    expect(await list()).toMatchObject({ pendingOps: null, pendingReportedAt: null });
    const good = op('shift', 'open', shiftOpenPayload(fx));
    const bad = op('shift', 'open', { ...shiftOpenPayload(fx), openingFloat: -1 });
    const failed = op('widget', 'x', {});
    await pushOps(ctx.app, fx.dev, [good, bad, failed], { 'x-diyaf-pending-ops': '5' });
    // 1 applied; the 2 rejected stay in the device's outboxFailed, so they still count
    const d1 = await list();
    expect(d1.pendingOps).toBe(4);
    expect(d1.pendingReportedAt).not.toBeNull();
    // a replay is settled as duplicate
    await pushOps(ctx.app, fx.dev, [good], { 'x-diyaf-pending-ops': '1' });
    expect((await list()).pendingOps).toBe(0);
    const pull = await ctx.app.inject({
      method: 'GET',
      url: `${api}/sync/pull`,
      headers: { ...bearer(fx.dev.token), 'x-diyaf-pending-ops': '7' },
    });
    expect(pull.statusCode).toBe(200);
    expect((await list()).pendingOps).toBe(7);
    for (const junk of ['-1', 'abc', '1.5', '']) {
      await ctx.app.inject({
        method: 'GET',
        url: `${api}/sync/pull`,
        headers: { ...bearer(fx.dev.token), 'x-diyaf-pending-ops': junk },
      });
    }
    expect((await list()).pendingOps).toBe(7);
    // revoke returns the admin shape too
    const rev = json(await fx.A.post(`/devices/${fx.dev.id}/revoke`));
    expect(rev).toMatchObject({ pendingOps: 7 });
    expect(rev.pendingReportedAt).toEqual(expect.any(String));
  });
});

describe('events', () => {
  it('publishes domain events only after the op committed', async () => {
    const fx = await fresh('EVT');
    const seen: DomainEvent[] = [];
    const listener = (e: DomainEvent) => seen.push(e);
    domainEvents.on(DOMAIN_EVENT_CHANNEL, listener);
    try {
      const id = newId();
      const line = makeLine(fx, id, { sent: true });
      await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [line], version: 1 })]);
      expect(seen).toEqual([
        expect.objectContaining({ type: 'order.changed', orderId: id, newLineIds: [line.id] }),
      ]);
      seen.length = 0;
      const s = makeSettle(fx, { counter: 1 });
      posting.postEvent.mockRejectedValueOnce(transient());
      await pushRaw(ctx.app, fx.dev.token, {
        deviceId: fx.dev.id,
        ops: [op('order', 'settle', s)],
      });
      expect(seen).toHaveLength(0);
    } finally {
      domainEvents.off(DOMAIN_EVENT_CHANNEL, listener);
    }
  });
});

describe('tenancy', () => {
  it("device B cannot read, change, settle or refund tenant A's order", async () => {
    const A = await fresh('TA');
    const B = await fresh('TB');
    const id = newId();
    const line = makeLine(A, id);
    await pushOps(ctx.app, A.dev, [upsertOp(A, { id, lines: [line], version: 1 })]);
    const s = makeSettle(A, { orderId: id, lines: [line], counter: 1 });
    await pushOps(ctx.app, A.dev, [op('order', 'settle', s)]);
    const before = await orderRow(id);

    // B pretends the order is theirs
    const mine = makeOrder(B, { id, lines: [makeLine(B, id)], version: 50 });
    const up = await pushOps(ctx.app, B.dev, [op('order', 'upsert', mine)]);
    expect(up.results[0]?.error?.code).toBe('DEVICE_MISMATCH');
    const st = makeSettle(B, { orderId: id, counter: 1 });
    expect(
      (await pushOps(ctx.app, B.dev, [op('order', 'settle', st)])).results[0]?.error?.code,
    ).toBe('DEVICE_MISMATCH');
    const rf = makeRefund(B, makeSettle(B, { orderId: id, counter: 1 }), 2);
    expect(
      (await pushOps(ctx.app, B.dev, [op('order', 'refund', rf)])).results[0]?.error?.code,
    ).toBe('NOT_FOUND');
    // B re-using A's shift id
    expect(
      (await pushOps(ctx.app, B.dev, [op('shift', 'open', shiftOpenPayload(B, A.shiftId))]))
        .results[0]?.error?.code,
    ).toBe('DEVICE_MISMATCH');

    expect(await orderRow(id)).toEqual(before);
    expect(await lineRows(id)).toHaveLength(1);
    expect(await ctx.db.select().from(invoices).where(eq(invoices.orderId, id))).toHaveLength(1);

    // reads
    const open = await ctx.app.inject({
      method: 'GET',
      url: `${api}/orders/open`,
      headers: bearer(B.dev.token),
    });
    expect(JSON.stringify(open.json())).not.toContain(id);
    expect((await B.A.get(`/orders/${id}`)).statusCode).toBe(404);
    expect((await B.A.get(`/invoices/${s.invoice.id}`)).statusCode).toBe(404);
    expect(json(await B.A.get('/orders')).items).toEqual([]);
    expect(json(await B.A.get('/invoices')).items).toEqual([]);
    expect((await A.A.get(`/orders/${id}`)).statusCode).toBe(200);
  });
});
