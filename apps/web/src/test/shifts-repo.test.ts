vi.mock('@diyaf/shared', async (orig) =>
  (await import('./shared-fallback')).withSharedFallbacks(await orig()),
);

import { shiftDtoSchema, shiftReportSchema, syncOpSchema, type OpResult } from '@diyaf/shared';
import { db, getMeta, setMeta } from '../db/dexie';
import { SalesError, salesRepo, type SalesErrorCode } from '../db/repos/sales';
import { shiftRepo } from '../db/repos/shifts';
import { pushOnce } from '../sync/push';
import { toWireOp } from '../sync/outbox';
import { sharedOverrides } from './shared-fallback';
import { draft, expectOutboxValid, line, outboxActions, sales, seedSales } from './sales-fixtures';
import { ids, json } from './sync-fixtures';

const cashier = ids.cashier;
const FLOAT = 50_000;

async function expectCode(p: Promise<unknown>, code: SalesErrorCode) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SalesError);
  expect((err as SalesError).code).toBe(code);
  return err as SalesError;
}

async function snapshot() {
  return {
    shifts: await db.shifts.toArray(),
    cash: await db.cashMovements.toArray(),
    outbox: await db.outbox.toArray(),
  };
}

const openShift = () => salesRepo.openShift({ openingFloat: FLOAT, userId: cashier });

/** A paid order: cash tendered `tendered` for a `total` order (change = tendered − total). */
async function cashSale(total: number, tendered = total) {
  const agg = await salesRepo.saveOrder(draft({ lines: [line({ unitPrice: total })] }));
  return salesRepo.settleOrder({
    orderId: agg.order.id,
    expectedVersion: agg.order.version,
    tenders: [{ method: 'cash', amount: tendered }],
    userId: cashier,
  });
}

async function cardSale(total: number) {
  const agg = await salesRepo.saveOrder(draft({ lines: [line({ unitPrice: total })] }));
  return salesRepo.settleOrder({
    orderId: agg.order.id,
    expectedVersion: agg.order.version,
    tenders: [{ method: 'card', amount: total }],
    userId: cashier,
  });
}

const cashIn = (amount: number, reason = 'float top-up') =>
  shiftRepo.addCashMovement({ type: 'in', amount, reason, userId: cashier, approvedBy: null });
const cashOut = (amount: number, approvedBy: string | null = sales.manager, reason = 'supplier') =>
  shiftRepo.addCashMovement({ type: 'out', amount, reason, userId: cashier, approvedBy });

beforeEach(async () => {
  await seedSales();
  for (const k of Object.keys(sharedOverrides))
    delete sharedOverrides[k as keyof typeof sharedOverrides];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('cash movements', () => {
  it('cash in: row + cash_movement.create op in one go; the shift version is not bumped', async () => {
    const s = await openShift();
    const m = await cashIn(2_000, '  change from bank  ');
    expect(m).toMatchObject({
      shiftId: s.id,
      branchId: ids.branch,
      deviceId: ids.device,
      userId: cashier,
      type: 'in',
      amount: 2_000,
      reason: 'change from bank',
      approvedBy: null,
      businessDate: s.businessDate,
    });
    expect(await shiftRepo.listCashMovements(s.id)).toEqual([m]);
    expect((await shiftRepo.getShift(s.id))!.version).toBe(1);
    expect(await outboxActions()).toEqual(['shift.open', 'cash_movement.create']);
    const op = (await db.outbox.orderBy(':id').last())!;
    expect(op.payload).toEqual({
      id: m.id,
      shiftId: s.id,
      userId: cashier,
      type: 'in',
      amount: 2_000,
      reason: 'change from bank',
      approvedBy: null,
      businessDate: s.businessDate,
      createdAt: m.createdAt,
    });
    await expectOutboxValid();
  });

  it('cash in drops an approver (none is needed)', async () => {
    await openShift();
    const m = await shiftRepo.addCashMovement({
      type: 'in',
      amount: 100,
      reason: 'x',
      userId: cashier,
      approvedBy: sales.manager,
    });
    expect(m.approvedBy).toBeNull();
    await expectOutboxValid();
  });

  it('cash out needs an active approver and may not exceed the expected drawer cash', async () => {
    const s = await openShift();
    await cashSale(1_500, 2_000); // cash kept: 1 500 (change never counts)
    await cardSale(9_000); // card never counts
    await cashIn(500);
    const expected = FLOAT + 1_500 + 500;

    const before = await snapshot();
    await expectCode(cashOut(100, null), 'APPROVAL_REQUIRED');
    await expectCode(cashOut(100, cashier), 'NOT_AN_APPROVER');
    const e = await expectCode(cashOut(expected + 1), 'CASH_OUT_EXCEEDS_DRAWER');
    expect(e.details).toEqual({ expected });
    expect(await snapshot()).toEqual(before);

    const out = await cashOut(expected);
    expect(out).toMatchObject({ type: 'out', amount: expected, approvedBy: sales.manager });
    // the drawer is now empty: even 1 halala more is refused
    await expectCode(cashOut(1), 'CASH_OUT_EXCEEDS_DRAWER');
    expect((await shiftRepo.listCashMovements(s.id)).map((m) => m.type)).toEqual(['in', 'out']);
    await expectOutboxValid();
  });

  it('an inactive manager cannot approve a cash out', async () => {
    await openShift();
    await db.users.update(sales.manager, { isActive: false });
    await expectCode(cashOut(100), 'NOT_AN_APPROVER');
  });

  it('validates amount and reason; refuses without an open shift', async () => {
    await expectCode(cashIn(100), 'NO_OPEN_SHIFT');
    await openShift();
    for (const bad of [0, -1, 1.5, Number.NaN, 10_000_001]) {
      await expectCode(cashIn(bad), 'INVALID_AMOUNT');
    }
    expect((await cashIn(10_000_000)).amount).toBe(10_000_000);
    await expectCode(cashIn(100, '   '), 'REASON_REQUIRED');
    expect(await db.cashMovements.count()).toBe(1);
  });

  it('a failure inside the transaction writes neither the row nor the op', async () => {
    await openShift();
    sharedOverrides.expectedCash = () => {
      throw new Error('boom');
    };
    const before = await snapshot();
    await expect(cashOut(100)).rejects.toThrow('boom');
    expect(await snapshot()).toEqual(before);
  });
});

describe('close (blind count)', () => {
  it('preview reveals expected and variance; only the first reveal is stored, no sale data', async () => {
    const s = await openShift();
    await cashSale(2_000);
    const before = await snapshot();
    expect(await shiftRepo.previewClose(52_000)).toEqual({
      shiftId: s.id,
      expectedCash: 52_000,
      countedCash: 52_000,
      variance: 0,
      firstCount: 52_000,
      recount: false,
      needsApproval: false,
    });
    expect(await shiftRepo.previewClose(51_500)).toMatchObject({
      variance: -500,
      firstCount: 52_000,
      recount: true,
      needsApproval: true,
    });
    expect(await snapshot()).toEqual(before);
    expect(await getMeta('closeReveal')).toMatchObject({ shiftId: s.id, firstCount: 52_000 });
  });

  it('blocks on active orders (count in details), bad amounts and a missing shift', async () => {
    await expectCode(shiftRepo.previewClose(0), 'NO_OPEN_SHIFT');
    await openShift();
    const held = await salesRepo.holdOrder(draft());
    await salesRepo.saveOrder(draft());
    expect(await shiftRepo.getActiveOrderCount()).toBe(2);
    const e = await expectCode(shiftRepo.previewClose(FLOAT), 'ACTIVE_ORDERS');
    expect(e.details).toEqual({ count: 2 });
    await expectCode(
      shiftRepo.closeShift({
        countedCash: FLOAT,
        expectedCash: FLOAT,
        userId: cashier,
        approvedBy: null,
      }),
      'ACTIVE_ORDERS',
    );
    await salesRepo.cancelOrder({
      orderId: held.order.id,
      expectedVersion: held.order.version,
      reason: 'x',
      userId: cashier,
      approvedBy: null,
    });
    expect(await shiftRepo.getActiveOrderCount()).toBe(1);
    for (const o of await salesRepo.listOpenOrders()) {
      await salesRepo.cancelOrder({
        orderId: o.order.id,
        expectedVersion: o.order.version,
        reason: 'x',
        userId: cashier,
        approvedBy: null,
      });
    }
    expect(await shiftRepo.getActiveOrderCount()).toBe(0);
    await expectCode(shiftRepo.previewClose(-1), 'INVALID_AMOUNT');
    await expectCode(shiftRepo.previewClose(100_000_001), 'INVALID_AMOUNT');
    await expectCode(shiftRepo.previewClose(0.5), 'INVALID_AMOUNT');
  });

  it('balanced close: shift closed (v2, Z stored, no approver) + shift.close op, atomically', async () => {
    const s = await openShift();
    await cashSale(2_000, 5_000);
    await cardSale(1_000);
    await cashIn(1_000);
    await cashOut(300);
    const p = await shiftRepo.previewClose(FLOAT + 2_000 + 1_000 - 300);
    expect(p.variance).toBe(0);

    const { shift, report } = await shiftRepo.closeShift({
      countedCash: p.countedCash,
      expectedCash: p.expectedCash,
      userId: cashier,
      approvedBy: null,
    });
    expect(shiftDtoSchema.safeParse(shift).success).toBe(true);
    expect(shiftReportSchema.safeParse(report).success).toBe(true);
    expect(shift).toMatchObject({
      id: s.id,
      status: 'closed',
      closedBy: cashier,
      expectedCash: 52_700,
      countedCash: 52_700,
      variance: 0,
      closeApprovedBy: null,
      version: 2,
    });
    expect(shift.zSummary).toEqual(report);
    expect(report).toMatchObject({
      kind: 'z',
      shiftId: s.id,
      deviceCode: 'P01',
      generatedAt: shift.closedAt,
      closedAt: shift.closedAt,
      cash: { expected: 52_700, counted: 52_700, variance: 0, cashIn: 1_000, cashOut: 300 },
      sales: { count: 2, total: 3_000 },
    });
    expect(await db.shifts.get(s.id)).toEqual(shift);
    expect(await outboxActions()).toEqual([
      'shift.open',
      'order.upsert',
      'order.settle',
      'order.upsert',
      'order.settle',
      'cash_movement.create',
      'cash_movement.create',
      'shift.close',
    ]);
    const op = (await db.outbox.orderBy(':id').last())!;
    expect(op.payload).toEqual({
      id: s.id,
      closedBy: cashier,
      closedAt: shift.closedAt,
      expectedCash: 52_700,
      countedCash: 52_700,
      variance: 0,
      closeApprovedBy: null,
      zSummary: report,
      version: 2,
    });
    await expectOutboxValid();
    // meta.ticketSeq is left as is
    expect((await db.meta.get('ticketSeq'))?.value).toMatchObject({ shiftId: s.id, last: 2 });
  });

  it('variance ≠ 0 needs an active approver; it is stored on the shift and the Z', async () => {
    await openShift();
    await cashSale(1_000);
    const p = await shiftRepo.previewClose(FLOAT + 900);
    expect(p).toMatchObject({ variance: -100, needsApproval: true });
    const base = { countedCash: p.countedCash, expectedCash: p.expectedCash, userId: cashier };
    const before = await snapshot();
    await expectCode(shiftRepo.closeShift({ ...base, approvedBy: null }), 'APPROVAL_REQUIRED');
    await expectCode(shiftRepo.closeShift({ ...base, approvedBy: cashier }), 'NOT_AN_APPROVER');
    expect(await snapshot()).toEqual(before);
    const { shift, report } = await shiftRepo.closeShift({ ...base, approvedBy: sales.manager });
    expect(shift).toMatchObject({ variance: -100, closeApprovedBy: sales.manager });
    expect(report.closeApprovedBy).toMatchObject({ id: sales.manager, nameEn: 'Manager' });
    expect(report.cash).toMatchObject({ counted: FLOAT + 900, variance: -100 });
    await expectOutboxValid();
  });

  it('variance = 0 stores no approver even if one is passed', async () => {
    await openShift();
    const { shift } = await shiftRepo.closeShift({
      countedCash: FLOAT,
      expectedCash: FLOAT,
      userId: cashier,
      approvedBy: sales.manager,
    });
    expect(shift.closeApprovedBy).toBeNull();
    await expectOutboxValid();
  });

  it('STALE_SHIFT when the drawer changed since the preview (e.g. another tab sold)', async () => {
    await openShift();
    const p = await shiftRepo.previewClose(FLOAT);
    await cashSale(700);
    const before = await snapshot();
    const e = await expectCode(
      shiftRepo.closeShift({
        countedCash: p.countedCash,
        expectedCash: p.expectedCash,
        userId: cashier,
        approvedBy: null,
      }),
      'STALE_SHIFT',
    );
    expect(e.details).toEqual({ expected: FLOAT + 700 });
    expect(await snapshot()).toEqual(before);
  });

  it('a failing report build aborts the whole close (no closed shift, no op)', async () => {
    await openShift();
    sharedOverrides.computeShiftReport = () => {
      throw new RangeError('bad report');
    };
    const before = await snapshot();
    await expect(
      shiftRepo.closeShift({
        countedCash: FLOAT,
        expectedCash: FLOAT,
        userId: cashier,
        approvedBy: null,
      }),
    ).rejects.toThrow('bad report');
    expect(await snapshot()).toEqual(before);
    expect(await salesRepo.getOpenShift()).toBeDefined();
  });

  it('after the close: sales and cash movements refuse, a new shift opens with fresh tickets', async () => {
    const s1 = await openShift();
    await cashSale(1_000);
    await shiftRepo.closeShift({
      countedCash: FLOAT + 1_000,
      expectedCash: FLOAT + 1_000,
      userId: cashier,
      approvedBy: null,
    });
    await expectCode(salesRepo.saveOrder(draft()), 'NO_OPEN_SHIFT');
    await expectCode(cashIn(100), 'NO_OPEN_SHIFT');
    await expectCode(
      shiftRepo.closeShift({ countedCash: 0, expectedCash: 0, userId: cashier, approvedBy: null }),
      'NO_OPEN_SHIFT',
    );
    expect((await shiftRepo.getLastClosedShift())!.id).toBe(s1.id);

    const s2 = await openShift();
    // the new shift's expected cash starts from its own float only
    expect((await shiftRepo.previewClose(0)).expectedCash).toBe(FLOAT);
    const o = await salesRepo.saveOrder(draft());
    expect(o.order.ticketNo).toBe(1);
    expect(o.order.shiftId).toBe(s2.id);
  });
});

describe('blind-count reveal survives reloads (decision #90)', () => {
  const close = (countedCash: number, expectedCash: number, approvedBy: string | null) =>
    shiftRepo.closeShift({ countedCash, expectedCash, userId: cashier, approvedBy });

  it('the first reveal is persisted and restored after a reload', async () => {
    const s = await openShift();
    expect(await shiftRepo.getCloseReveal()).toBeNull();
    await shiftRepo.previewClose(FLOAT - 500);
    // "reload": the tab goes away; a fresh connection reads the reveal back
    db.close();
    await db.open();
    expect(await shiftRepo.getCloseReveal()).toEqual({
      shiftId: s.id,
      expectedCash: FLOAT,
      countedCash: FLOAT - 500,
      variance: -500,
      firstCount: FLOAT - 500,
      recount: false,
      needsApproval: true,
    });
    // still never overwritten by later previews
    await shiftRepo.previewClose(FLOAT);
    expect((await shiftRepo.getCloseReveal())!.firstCount).toBe(FLOAT - 500);
  });

  it('a recount to the expected amount needs the PIN; the approver is verified but not stored', async () => {
    await openShift();
    await shiftRepo.previewClose(FLOAT - 500); // revealed: short by 5 SAR
    const p = await shiftRepo.previewClose(FLOAT); // "recount" to the exact expected amount
    expect(p).toMatchObject({
      variance: 0,
      recount: true,
      needsApproval: true,
      firstCount: FLOAT - 500,
    });
    const before = await snapshot();
    const e = await expectCode(close(FLOAT, FLOAT, null), 'APPROVAL_REQUIRED');
    expect(e.details).toEqual({ recount: true });
    await expectCode(close(FLOAT, FLOAT, cashier), 'NOT_AN_APPROVER');
    expect(await snapshot()).toEqual(before);

    const { shift, report } = await close(FLOAT, FLOAT, sales.manager);
    expect(shift).toMatchObject({ variance: 0, closeApprovedBy: null });
    expect(report.closeApprovedBy).toBeNull();
    const op = (await db.outbox.orderBy(':id').last())!;
    expect(op.action).toBe('close');
    expect((op.payload as { closeApprovedBy: unknown }).closeApprovedBy).toBeNull();
    expect(syncOpSchema.safeParse(toWireOp(op)).success).toBe(true);
    await expectOutboxValid();
    expect(await getMeta('closeReveal')).toBeUndefined();
    expect(await shiftRepo.getCloseReveal()).toBeNull();
  });

  it('a recount after a reload is still a recount (no PIN bypass by navigating away)', async () => {
    await openShift();
    await shiftRepo.previewClose(FLOAT - 100);
    db.close();
    await db.open();
    await expectCode(close(FLOAT, FLOAT, null), 'APPROVAL_REQUIRED');
    expect((await shiftRepo.previewClose(FLOAT)).recount).toBe(true);
  });

  it('a recount after STALE_SHIFT needs the PIN too', async () => {
    await openShift();
    const p = await shiftRepo.previewClose(FLOAT);
    await cashSale(700);
    await expectCode(close(p.countedCash, p.expectedCash, null), 'STALE_SHIFT');
    const again = await shiftRepo.previewClose(FLOAT + 700);
    expect(again).toMatchObject({ variance: 0, recount: true, needsApproval: true });
    await expectCode(close(FLOAT + 700, FLOAT + 700, null), 'APPROVAL_REQUIRED');
  });

  it('entering the same first count again needs no PIN when the variance is 0', async () => {
    await openShift();
    await shiftRepo.previewClose(FLOAT);
    expect(await shiftRepo.previewClose(FLOAT)).toMatchObject({
      recount: false,
      needsApproval: false,
    });
    const { shift } = await close(FLOAT, FLOAT, null);
    expect(shift.closeApprovedBy).toBeNull();
    await expectOutboxValid();
  });

  it('a reveal of another (closed) shift is ignored and replaced; the close clears it', async () => {
    const s1 = await openShift();
    await shiftRepo.previewClose(FLOAT);
    await close(FLOAT, FLOAT, null);
    expect(await getMeta('closeReveal')).toBeUndefined();
    // a leftover from an older shift (e.g. written by an older build) must not count
    await setMeta('closeReveal', {
      shiftId: s1.id,
      firstCount: 1,
      revealedAt: new Date().toISOString(),
    });
    const s2 = await openShift();
    expect(await shiftRepo.getCloseReveal()).toBeNull();
    expect(await shiftRepo.previewClose(FLOAT)).toMatchObject({
      recount: false,
      firstCount: FLOAT,
    });
    expect(await getMeta('closeReveal')).toMatchObject({ shiftId: s2.id, firstCount: FLOAT });
    const { shift } = await close(FLOAT, FLOAT, null);
    expect(shift.id).toBe(s2.id);
  });
});

describe('reports', () => {
  it('X is live for the open shift; Z is the stored copy of a closed shift', async () => {
    const s = await openShift();
    expect(await shiftRepo.getShiftReport(s.id, 'z')).toBeUndefined();
    const x1 = (await shiftRepo.getShiftReport(s.id, 'x'))!;
    expect(x1).toMatchObject({
      kind: 'x',
      closedAt: null,
      cash: { expected: FLOAT, counted: null },
    });
    expect(shiftReportSchema.safeParse(x1).success).toBe(true);
    await cashSale(1_200);
    const x2 = (await shiftRepo.getShiftReport(s.id, 'x'))!;
    expect(x2.cash.expected).toBe(FLOAT + 1_200);
    expect(x2.sales.count).toBe(1);

    const { report } = await shiftRepo.closeShift({
      countedCash: FLOAT + 1_200,
      expectedCash: FLOAT + 1_200,
      userId: cashier,
      approvedBy: null,
    });
    expect(await shiftRepo.getShiftReport(s.id, 'x')).toBeUndefined();
    // never recomputed: changing the rows afterwards does not change the stored Z
    sharedOverrides.computeShiftReport = () => {
      throw new Error('must not recompute');
    };
    expect(await shiftRepo.getShiftReport(s.id, 'z')).toEqual(report);
    expect(
      await shiftRepo.getShiftReport('01900000-0000-7000-8000-0000000fffff', 'z'),
    ).toBeUndefined();
  });

  it('getLastClosedShift picks the latest close of this device', async () => {
    expect(await shiftRepo.getLastClosedShift()).toBeUndefined();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
    const a = await openShift();
    vi.setSystemTime(new Date('2026-11-19T15:00:00Z'));
    await shiftRepo.closeShift({
      countedCash: FLOAT,
      expectedCash: FLOAT,
      userId: cashier,
      approvedBy: null,
    });
    vi.setSystemTime(new Date('2026-11-19T16:00:00Z'));
    const b = await openShift();
    vi.setSystemTime(new Date('2026-11-19T23:00:00Z'));
    await shiftRepo.closeShift({
      countedCash: FLOAT,
      expectedCash: FLOAT,
      userId: cashier,
      approvedBy: null,
    });
    vi.useRealTimers();
    expect((await shiftRepo.getLastClosedShift())!.id).toBe(b.id);
    expect((await shiftRepo.getShift(a.id))!.status).toBe('closed');
  });
});

describe('offline → online', () => {
  it('a whole offline shift (sales, cash in/out, close) syncs later in order, exactly once', async () => {
    // offline: every fetch fails
    await openShift();
    await cashSale(2_500, 3_000);
    await cashIn(1_000);
    await cashOut(400);
    const p = await shiftRepo.previewClose(FLOAT + 2_500 + 1_000 - 400 - 50);
    await shiftRepo.closeShift({
      countedCash: p.countedCash,
      expectedCash: p.expectedCash,
      userId: cashier,
      approvedBy: sales.manager,
    });
    const offline = await pushOnce({ force: true });
    expect(offline.status).not.toBe('done');
    const ops = await outboxActions();
    expect(ops).toEqual([
      'shift.open',
      'order.upsert',
      'order.settle',
      'cash_movement.create',
      'cash_movement.create',
      'shift.close',
    ]);
    await expectOutboxValid();

    // online: a server that commits the first batch but loses its response, then answers
    const stored = new Map<string, string>();
    const received: string[] = [];
    let lose = 1;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url !== '/api/v1/sync/push') throw new TypeError(`unexpected ${url}`);
        const body = JSON.parse(String(init?.body)) as {
          ops: { opId: string; entity: string; action: string }[];
        };
        const results: OpResult[] = body.ops.map((op) => {
          received.push(`${op.entity}.${op.action}`);
          if (stored.has(op.opId)) return { opId: op.opId, status: 'duplicate' };
          stored.set(op.opId, `${op.entity}.${op.action}`);
          return { opId: op.opId, status: 'applied' };
        });
        if (lose-- > 0) throw new TypeError('Failed to fetch');
        return json({ results, serverTime: new Date().toISOString() });
      }),
    );
    await pushOnce({ force: true });
    expect(await db.outbox.count()).toBe(ops.length); // response lost: nothing removed
    await pushOnce({ force: true });
    expect(await db.outbox.count()).toBe(0);
    expect(await db.outboxFailed.count()).toBe(0);
    expect([...stored.values()]).toEqual(ops); // applied once each, in creation order
    expect(received).toEqual([...ops, ...ops]); // the retry was answered `duplicate`
  });
});
