import { newId } from '@diyaf/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cashMovements, shifts, syncOps, users } from '../src/db/schema';
import { DOMAIN_EVENT_CHANNEL, domainEvents, type DomainEvent } from '../src/services/events';
import { createTestApp, createTestTenant, type TestCtx } from './helpers';
import {
  addPosDevice,
  createFixture,
  makeLine,
  makeSettle,
  op,
  openShift,
  pushOps,
  shiftOpenPayload,
  upsertOp,
  type Fixture,
} from './m2-helpers';
import { makeCash, makeClose } from './m3-helpers';

/*
 * M3.1: shift.close and cash_movement.create push handlers (ARCHITECTURE §12.4, §5.4.10,
 * decision #91). Posting is the no-op hook; it is mocked to assert what the handlers post.
 */
const posting = vi.hoisted(() => ({
  postEvent: vi.fn(async (..._a: unknown[]) => ({ status: 'empty' })),
}));
vi.mock('../src/services/posting', () => posting);

let ctx: TestCtx;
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

async function fresh(label: string): Promise<Fixture> {
  const fx = await createFixture(ctx, label);
  await openShift(ctx, fx);
  return fx;
}

const result = async (opId: string) =>
  (await ctx.db.select().from(syncOps).where(eq(syncOps.opId, opId)))[0];
const warningCodes = async (opId: string): Promise<string[]> =>
  (((await result(opId))?.result as { warnings?: { code: string }[] } | null)?.warnings ?? []).map(
    (w) => w.code,
  );
const shiftRow = async (id: string) =>
  (await ctx.db.select().from(shifts).where(eq(shifts.id, id)))[0];

function captureEvents(): { events: DomainEvent[]; stop: () => void } {
  const events: DomainEvent[] = [];
  const fn = (e: DomainEvent) => events.push(e);
  domainEvents.on(DOMAIN_EVENT_CHANNEL, fn);
  return { events, stop: () => domainEvents.off(DOMAIN_EVENT_CHANNEL, fn) };
}

describe('cash_movement.create', () => {
  it('cash in: applied, branch/device from the token, event + posting, duplicate and stale on replay', async () => {
    const fx = await fresh('CM1');
    const cap = captureEvents();
    const m = makeCash(fx, { type: 'in', amount: 2500 });
    const o = op('cash_movement', 'create', m);
    const r = await pushOps(ctx.app, fx.dev, [o]);
    cap.stop();
    expect(r.results[0]?.status).toBe('applied');
    const [row] = await ctx.db.select().from(cashMovements).where(eq(cashMovements.id, m.id));
    expect(row).toMatchObject({
      tenantId: fx.tenant.tenantId,
      branchId: fx.tenant.branchId,
      deviceId: fx.dev.id,
      shiftId: fx.shiftId,
      type: 'in',
      amount: 2500,
      approvedBy: null,
    });
    expect(cap.events.find((e) => e.type === 'cash_movement.created')).toMatchObject({
      cashMovementId: m.id,
      shiftId: fx.shiftId,
      branchId: fx.tenant.branchId,
    });
    expect(posting.postEvent).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      sourceType: 'cash_in',
      cashMovementId: m.id,
    });
    // same op again -> duplicate; same movement id under a new opId -> stale; nothing doubled
    const again = await pushOps(ctx.app, fx.dev, [o, op('cash_movement', 'create', m)]);
    expect(again.results.map((x) => x.status)).toEqual(['duplicate', 'stale']);
    expect(
      await ctx.db.select().from(cashMovements).where(eq(cashMovements.shiftId, fx.shiftId)),
    ).toHaveLength(1);
  });

  it('cash out: approver required by the contract; manager ok; non-approver role is a warning; foreign user rejected', async () => {
    const fx = await fresh('CM2');
    const noApprover = op('cash_movement', 'create', {
      ...makeCash(fx, { type: 'out' }),
      approvedBy: null,
    });
    const inWithApprover = op(
      'cash_movement',
      'create',
      makeCash(fx, { type: 'in', approvedBy: fx.managerId }),
    );
    const bad = await pushOps(ctx.app, fx.dev, [noApprover, inWithApprover]);
    expect(bad.results.map((x) => [x.status, x.error?.code])).toEqual([
      ['rejected', 'VALIDATION_FAILED'],
      ['rejected', 'VALIDATION_FAILED'],
    ]);

    const ok = op('cash_movement', 'create', makeCash(fx, { type: 'out', amount: 500 }));
    const cashierApproves = op(
      'cash_movement',
      'create',
      makeCash(fx, { type: 'out', approvedBy: fx.tenant.cashierId }),
    );
    const foreign = await createTestTenant(ctx.db, 'CM2-F');
    const foreignApprover = op(
      'cash_movement',
      'create',
      makeCash(fx, { type: 'out', approvedBy: foreign.ownerId }),
    );
    const foreignUser = op(
      'cash_movement',
      'create',
      makeCash(fx, { type: 'in', userId: foreign.cashierId }),
    );
    const r = await pushOps(ctx.app, fx.dev, [ok, cashierApproves, foreignApprover, foreignUser]);
    expect(r.results.map((x) => [x.status, x.error?.code])).toEqual([
      ['applied', undefined],
      ['applied', undefined],
      ['rejected', 'USER_NOT_ALLOWED'],
      ['rejected', 'USER_NOT_ALLOWED'],
    ]);
    expect(await warningCodes(ok.opId)).toEqual([]);
    expect(await warningCodes(cashierApproves.opId)).toContain('APPROVER_ROLE_CHANGED');
    expect(posting.postEvent).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      sourceType: 'cash_out',
      cashMovementId: (ok.payload as { id: string }).id,
    });
    // rejected ops wrote nothing
    expect(
      await ctx.db.select().from(cashMovements).where(eq(cashMovements.shiftId, fx.shiftId)),
    ).toHaveLength(2);
  });

  it('shift checks: unknown -> NOT_FOUND, other device -> DEVICE_MISMATCH, closed -> applied with SHIFT_CLOSED_LATE, date mismatch warns', async () => {
    const fx = await fresh('CM3');
    const p2 = await addPosDevice(fx, 'P2');
    const s2 = newId();
    await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(fx, s2))]);

    const unknown = op('cash_movement', 'create', makeCash(fx, { shiftId: newId() }));
    const foreignShift = op('cash_movement', 'create', makeCash(fx, { shiftId: s2 }));
    const dateOff = op('cash_movement', 'create', makeCash(fx, { businessDate: '2026-11-18' }));
    const r = await pushOps(ctx.app, fx.dev, [unknown, foreignShift, dateOff]);
    expect(r.results.map((x) => [x.status, x.error?.code])).toEqual([
      ['rejected', 'NOT_FOUND'],
      ['rejected', 'DEVICE_MISMATCH'],
      ['applied', undefined],
    ]);
    expect(await warningCodes(dateOff.opId)).toEqual(['BUSINESS_DATE_MISMATCH']);

    // the movement id of ANOTHER device (same tenant) -> DEVICE_MISMATCH, not stale
    const mine = makeCash(fx);
    await pushOps(ctx.app, fx.dev, [op('cash_movement', 'create', mine)]);
    const steal = await pushOps(ctx.app, p2, [
      op('cash_movement', 'create', { ...mine, shiftId: s2 }),
    ]);
    expect(steal.results[0]?.error?.code).toBe('DEVICE_MISMATCH');

    // closed shift of this device: still applied
    const closeOp = op('shift', 'close', makeClose(fx));
    expect((await pushOps(ctx.app, fx.dev, [closeOp])).results[0]?.status).toBe('applied');
    const late = op('cash_movement', 'create', makeCash(fx));
    expect((await pushOps(ctx.app, fx.dev, [late])).results[0]?.status).toBe('applied');
    expect(await warningCodes(late.opId)).toEqual(['SHIFT_CLOSED_LATE']);
  });

  it("another tenant's shift id is NOT_FOUND (tenant isolation)", async () => {
    const a = await fresh('CM4a');
    const b = await fresh('CM4b');
    const r = await pushOps(ctx.app, b.dev, [
      op('cash_movement', 'create', makeCash(b, { shiftId: a.shiftId })),
    ]);
    expect(r.results[0]?.error?.code).toBe('NOT_FOUND');
  });
});

describe('shift.close', () => {
  it('balanced close: applied, fields stored as sent, shift.closed event, shift_close posted and no variance posting', async () => {
    const fx = await fresh('CL1');
    const cap = captureEvents();
    const p = makeClose(fx);
    expect(p.variance).toBe(0);
    const r = await pushOps(ctx.app, fx.dev, [op('shift', 'close', p)]);
    cap.stop();
    expect(r.results[0]?.status).toBe('applied');
    const s = await shiftRow(fx.shiftId);
    expect(s).toMatchObject({
      status: 'closed',
      closedBy: p.closedBy,
      expectedCash: 50000,
      countedCash: 50000,
      variance: 0,
      closeApprovedBy: null,
      version: 2,
    });
    expect(s?.closedAt?.toISOString()).toBe(p.closedAt);
    expect((s?.zSummary as { kind: string } | null)?.kind).toBe('z');
    expect(cap.events.find((e) => e.type === 'shift.closed')).toMatchObject({
      shiftId: fx.shiftId,
      deviceId: fx.dev.id,
    });
    const calls = posting.postEvent.mock.calls.map(
      (c) => (c[2] as { sourceType: string }).sourceType,
    );
    // fresh() opens the shift (shift_open), the close posts shift_close and never shift_variance
    expect(calls).toEqual(['shift_open', 'shift_close']);
    expect(posting.postEvent).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      sourceType: 'shift_close',
      shiftId: fx.shiftId,
    });
  });

  it('a failed posting never rejects the op: it is applied with warning POSTING_FAILED', async () => {
    const fx = await fresh('CL1w');
    posting.postEvent.mockImplementation(async () => ({
      status: 'failed',
      code: 'ACCOUNT_MISSING',
      message: 'x',
    }));
    const o = op('shift', 'close', makeClose(fx));
    const r = await pushOps(ctx.app, fx.dev, [o]);
    expect(r.results[0]?.status).toBe('applied');
    expect(await warningCodes(o.opId)).toContain('POSTING_FAILED');
  });

  it('variance <> 0: needs closeApprovedBy (zod), then posts shift_variance', async () => {
    const fx = await fresh('CL2');
    const noApprover = { ...makeClose(fx, { counted: 49000 }), closeApprovedBy: null };
    const bad = await pushOps(ctx.app, fx.dev, [op('shift', 'close', noApprover)]);
    expect(bad.results[0]?.status).toBe('rejected');
    expect(bad.results[0]?.error?.code).toBe('VALIDATION_FAILED');
    expect((await shiftRow(fx.shiftId))?.status).toBe('open');

    const p = makeClose(fx, { counted: 49000 });
    expect(p.variance).toBe(-1000);
    const r = await pushOps(ctx.app, fx.dev, [op('shift', 'close', p)]);
    expect(r.results[0]?.status).toBe('applied');
    expect(await shiftRow(fx.shiftId)).toMatchObject({
      variance: -1000,
      closeApprovedBy: fx.managerId,
    });
    expect(posting.postEvent).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      sourceType: 'shift_variance',
      shiftId: fx.shiftId,
    });
  });

  it('stale: already closed or version <= stored (serverVersion returned); duplicate op id', async () => {
    const fx = await fresh('CL3');
    const first = op('shift', 'close', makeClose(fx));
    expect((await pushOps(ctx.app, fx.dev, [first])).results[0]?.status).toBe('applied');
    const [dup, again] = (
      await pushOps(ctx.app, fx.dev, [first, op('shift', 'close', makeClose(fx, { version: 3 }))])
    ).results;
    expect(dup?.status).toBe('duplicate');
    expect(again).toMatchObject({ status: 'stale', serverVersion: 2 });

    const fx2 = await fresh('CL3b');
    const old = await pushOps(ctx.app, fx2.dev, [
      op('shift', 'close', makeClose(fx2, { version: 2 })),
    ]);
    expect(old.results[0]?.status).toBe('applied');
  });

  it('ownership: unknown shift NOT_FOUND, other tenant NOT_FOUND, other device DEVICE_MISMATCH, zSummary device mismatch', async () => {
    const fx = await fresh('CL4');
    const p2 = await addPosDevice(fx, 'P2');
    const s2 = newId();
    await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(fx, s2))]);
    const other = await fresh('CL4-other');

    const unknown = op('shift', 'close', makeClose(fx, { shiftId: newId() }));
    const foreignTenant = op('shift', 'close', makeClose(fx, { shiftId: other.shiftId }));
    const otherDevice = op('shift', 'close', makeClose(fx, { shiftId: s2 }));
    const badZ = op('shift', 'close', makeClose(fx, { deviceId: p2.id }));
    const r = await pushOps(ctx.app, fx.dev, [unknown, foreignTenant, otherDevice, badZ]);
    expect(r.results.map((x) => [x.status, x.error?.code])).toEqual([
      ['rejected', 'NOT_FOUND'],
      ['rejected', 'NOT_FOUND'],
      ['rejected', 'DEVICE_MISMATCH'],
      ['rejected', 'DEVICE_MISMATCH'],
    ]);
    expect((await shiftRow(other.shiftId))?.status).toBe('open');
    expect((await shiftRow(s2))?.status).toBe('open');
    expect((await shiftRow(fx.shiftId))?.status).toBe('open');
  });

  it('user refs: not in the tenant -> USER_NOT_ALLOWED; role/branch/approver problems are warnings (#91)', async () => {
    const fx = await fresh('CL5');
    const foreign = await createTestTenant(ctx.db, 'CL5-F');
    const foreignCloser = op('shift', 'close', makeClose(fx, { closedBy: foreign.cashierId }));
    const r1 = await pushOps(ctx.app, fx.dev, [foreignCloser]);
    expect(r1.results[0]?.error?.code).toBe('USER_NOT_ALLOWED');
    expect((await shiftRow(fx.shiftId))?.status).toBe('open');

    // approver is a cashier now: still applied, warning recorded
    const o = op(
      'shift',
      'close',
      makeClose(fx, { counted: 51000, approvedBy: fx.tenant.cashierId }),
    );
    expect((await pushOps(ctx.app, fx.dev, [o])).results[0]?.status).toBe('applied');
    expect(await warningCodes(o.opId)).toContain('APPROVER_ROLE_CHANGED');
    expect((await shiftRow(fx.shiftId))?.closeApprovedBy).toBe(fx.tenant.cashierId);
  });

  it('inactive or soft-deleted users are accepted with USER_INACTIVE warnings (#91)', async () => {
    const fx = await fresh('CL10');
    await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, fx.tenant.cashierId));
    await ctx.db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, fx.managerId));
    const cm = op('cash_movement', 'create', makeCash(fx, { type: 'out' }));
    expect((await pushOps(ctx.app, fx.dev, [cm])).results[0]?.status).toBe('applied');
    expect(await warningCodes(cm.opId)).toEqual(expect.arrayContaining(['USER_INACTIVE']));
    const cl = op('shift', 'close', makeClose(fx, { counted: 49000 }));
    expect((await pushOps(ctx.app, fx.dev, [cl])).results[0]?.status).toBe('applied');
    const codes = await warningCodes(cl.opId);
    expect(codes.filter((c) => c === 'USER_INACTIVE')).toHaveLength(2);
  });

  it('warnings, never rejections: ACTIVE_ORDERS_AT_CLOSE, EXPECTED_CASH_DIFFERS, BUSINESS_DATE_MISMATCH', async () => {
    const fx = await fresh('CL6');
    // an active order on the server
    const id = newId();
    await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [makeLine(fx, id)], version: 1 })]);
    // the device believes in a cash movement the server never got
    const unsynced = makeCash(fx, { type: 'in', amount: 700 });
    const o = op(
      'shift',
      'close',
      makeClose(fx, { movements: [unsynced], businessDate: '2026-11-18' }),
    );
    const r = await pushOps(ctx.app, fx.dev, [o]);
    expect(r.results[0]?.status).toBe('applied');
    const res = (await result(o.opId))?.result as {
      warnings: { code: string; detail?: string }[];
    };
    const byCode = Object.fromEntries(res.warnings.map((w) => [w.code, w.detail]));
    expect(byCode.ACTIVE_ORDERS_AT_CLOSE).toBe('1');
    expect(byCode.EXPECTED_CASH_DIFFERS).toBe('server=50000 device=50700');
    expect(byCode).toHaveProperty('BUSINESS_DATE_MISMATCH');
    expect((await shiftRow(fx.shiftId))?.expectedCash).toBe(50700);
  });

  it('a consistent close (server rows agree with the device) carries no warnings', async () => {
    const fx = await fresh('CL7');
    const m = makeCash(fx, { type: 'in', amount: 700 });
    const out = makeCash(fx, { type: 'out', amount: 200 });
    await pushOps(ctx.app, fx.dev, [
      op('cash_movement', 'create', m),
      op('cash_movement', 'create', out),
    ]);
    const o = op('shift', 'close', makeClose(fx, { movements: [m, out] }));
    expect((await pushOps(ctx.app, fx.dev, [o])).results[0]?.status).toBe('applied');
    expect(await warningCodes(o.opId)).toEqual([]);
    expect((await shiftRow(fx.shiftId))?.expectedCash).toBe(50500);
  });

  it('after the close the device can open a new shift; a late settle into the closed shift is applied with SHIFT_CLOSED_LATE; upsert still SHIFT_NOT_OPEN', async () => {
    const fx = await fresh('CL8');
    const oldShift = fx.shiftId;
    expect(
      (await pushOps(ctx.app, fx.dev, [op('shift', 'close', makeClose(fx))])).results[0]?.status,
    ).toBe('applied');
    const reopened = await pushOps(ctx.app, fx.dev, [
      op('shift', 'open', shiftOpenPayload(fx, newId())),
    ]);
    expect(reopened.results[0]?.status).toBe('applied');

    // the settle belongs to the CLOSED shift
    fx.shiftId = oldShift;
    const s2 = makeSettle(fx, { counter: 1 });
    const so = op('order', 'settle', s2);
    expect((await pushOps(ctx.app, fx.dev, [so])).results[0]?.status).toBe('applied');
    expect(await warningCodes(so.opId)).toContain('SHIFT_CLOSED_LATE');

    const id = newId();
    const up = await pushOps(ctx.app, fx.dev, [
      upsertOp(fx, { id, lines: [makeLine(fx, id)], version: 1 }),
    ]);
    expect(up.results[0]?.error?.code).toBe('SHIFT_NOT_OPEN');
  });

  it('every row is tenant-scoped: closing never touches another tenant (events carry the token branch)', async () => {
    const a = await fresh('CL9a');
    const b = await fresh('CL9b');
    await pushOps(ctx.app, a.dev, [op('shift', 'close', makeClose(a))]);
    expect((await shiftRow(b.shiftId))?.status).toBe('open');
    const rows = await ctx.db
      .select()
      .from(shifts)
      .where(and(eq(shifts.tenantId, b.tenant.tenantId), eq(shifts.status, 'closed')));
    expect(rows).toHaveLength(0);
  });
});
