vi.mock('@diyaf/shared', async (orig) =>
  (await import('./shared-fallback')).withSharedFallbacks(await orig()),
);

import { DEFAULT_PIH, newId, type OrderAggregate, type ReceiptModel } from '@diyaf/shared';
import { db, getMeta, setMeta, type LocalInvoice } from '../db/dexie';
import { SalesError, salesRepo, type SalesErrorCode } from '../db/repos/sales';
import { sharedOverrides } from './shared-fallback';
import {
  MANAGER_PIN,
  draft,
  expectOutboxValid,
  header,
  line,
  outboxActions,
  sales,
  seedSales,
} from './sales-fixtures';
import { ids } from './sync-fixtures';

const cashier = ids.cashier;

async function expectCode(p: Promise<unknown>, code: SalesErrorCode) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SalesError);
  expect((err as SalesError).code).toBe(code);
}

/** Snapshot of every store a sale writes, to prove a failed transaction wrote nothing. */
async function snapshot() {
  return {
    orders: await db.orders.toArray(),
    lines: await db.orderLines.toArray(),
    payments: await db.payments.toArray(),
    invoices: await db.invoices.toArray(),
    outbox: await db.outbox.toArray(),
    chain: await getMeta('invoiceChain'),
    ticketSeq: await getMeta('ticketSeq'),
  };
}

async function openShift() {
  return salesRepo.openShift({ openingFloat: 50_000, userId: cashier });
}

async function paidOrder(total = 1500): Promise<{ agg: OrderAggregate }> {
  const agg = await salesRepo.saveOrder(draft({ lines: [line({ unitPrice: total })] }));
  await salesRepo.settleOrder({
    orderId: agg.order.id,
    expectedVersion: agg.order.version,
    tenders: [{ method: 'cash', amount: total }],
    userId: cashier,
  });
  return { agg: (await salesRepo.getOrder(agg.order.id))! };
}

beforeEach(async () => {
  await seedSales();
  for (const k of Object.keys(sharedOverrides))
    delete sharedOverrides[k as keyof typeof sharedOverrides];
  // These tests never touch the network: any push attempt would be a bug.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network in repo tests'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shifts', () => {
  it('opens a shift offline: shift row, ticketSeq reset and shift.open op in one go', async () => {
    const s = await openShift();
    expect(s).toMatchObject({
      status: 'open',
      deviceId: ids.device,
      branchId: ids.branch,
      version: 1,
    });
    expect(s.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await salesRepo.getOpenShift()).toEqual(s);
    expect(await getMeta('ticketSeq')).toEqual({ shiftId: s.id, last: 0 });
    expect(await outboxActions()).toEqual(['shift.open']);
    await expectOutboxValid();
    await expectCode(openShift(), 'SHIFT_ALREADY_OPEN');
    expect(await db.shifts.count()).toBe(1);
  });

  it('refuses sale actions without a shift or a binding', async () => {
    await expectCode(salesRepo.saveOrder(draft()), 'NO_OPEN_SHIFT');
    await expectCode(salesRepo.nextTicketNo(), 'NO_OPEN_SHIFT');
    await db.meta.delete('device');
    await expectCode(openShift(), 'DEVICE_NOT_BOUND');
    expect(await db.outbox.count()).toBe(0);
  });

  it('business date is the shift’s (Asia/Riyadh), copied to its orders', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T21:30:00Z')); // 00:30 on the 20th in Riyadh
    const s = await openShift();
    expect(s.businessDate).toBe('2026-11-20');
    vi.setSystemTime(new Date('2026-11-20T22:30:00Z')); // next calendar day, same shift
    const o = await salesRepo.saveOrder(draft());
    expect(o.order.businessDate).toBe('2026-11-20');
    vi.useRealTimers();
  });
});

describe('ticket numbers', () => {
  it('count up per shift, survive cancels and reset on a new shift', async () => {
    const s1 = await openShift();
    expect(await salesRepo.nextTicketNo()).toBe(1);
    const a = await salesRepo.saveOrder(draft());
    const b = await salesRepo.saveOrder(draft());
    expect([a.order.ticketNo, b.order.ticketNo]).toEqual([1, 2]);
    await salesRepo.cancelOrder({
      orderId: b.order.id,
      expectedVersion: 1,
      reason: 'customer left',
      userId: cashier,
      approvedBy: null,
    });
    const c = await salesRepo.saveOrder(draft());
    expect(c.order.ticketNo).toBe(3);

    // Shift close is M3.3; simulate it.
    await db.shifts.update(s1.id, { status: 'closed' });
    const s2 = await openShift();
    expect(await salesRepo.nextTicketNo()).toBe(1);
    const d = await salesRepo.saveOrder(draft());
    expect(d.order).toMatchObject({ ticketNo: 1, shiftId: s2.id });
  });
});

describe('saveOrder and transitions', () => {
  beforeEach(openShift);

  it('creates, edits (version + 1) and coalesces pending upserts of the same order', async () => {
    const d = draft();
    const v1 = await salesRepo.saveOrder(d);
    expect(v1.order).toMatchObject({ status: 'open', version: 1, createdBy: cashier, ticketNo: 1 });
    expect(v1.order.total).toBe(1500);
    const v2 = await salesRepo.saveOrder({
      ...d,
      expectedVersion: 1,
      lines: [line({ ...d.lines[0]!, qty: 2 })],
    });
    expect(v2.order).toMatchObject({ version: 2, total: 3000, createdAt: v1.order.createdAt });
    expect(await outboxActions()).toEqual(['shift.open', 'order.upsert']);
    const op = (await db.outbox.orderBy(':id').last())!;
    expect((op.payload as OrderAggregate).order.version).toBe(2);
    await expectOutboxValid();
  });

  it('guards against stale screens and reused draft ids', async () => {
    const d = draft();
    await salesRepo.saveOrder(d);
    await expectCode(salesRepo.saveOrder(d), 'STALE_ORDER'); // create again with the same id
    await expectCode(salesRepo.saveOrder({ ...d, expectedVersion: 7 }), 'STALE_ORDER');
    await expectCode(
      salesRepo.saveOrder({ ...d, orderId: newId(), expectedVersion: 1 }),
      'ORDER_NOT_FOUND',
    );
  });

  it('validates the order type, table, customer and empty orders', async () => {
    await expectCode(salesRepo.saveOrder(draft({ lines: [] })), 'EMPTY_ORDER');
    await expectCode(
      salesRepo.saveOrder(draft({ header: header({ type: 'dine_in' }) })),
      'TABLE_REQUIRED',
    );
    await expectCode(
      salesRepo.saveOrder(draft({ header: header({ type: 'delivery', customerName: 'Ali' }) })),
      'CUSTOMER_REQUIRED',
    );
    await expectCode(
      salesRepo.saveOrder(
        draft({
          header: header({ type: 'delivery', customerName: 'Ali', customerPhone: '12345' }),
        }),
      ),
      'CUSTOMER_REQUIRED',
    );
    const dineIn = await salesRepo.saveOrder(
      draft({ header: header({ type: 'dine_in', tableId: ids.table, guests: 2 }) }),
    );
    await expectCode(
      salesRepo.saveOrder(draft({ header: header({ type: 'dine_in', tableId: ids.table }) })),
      'TABLE_OCCUPIED',
    );
    expect(await salesRepo.getTableOccupancy()).toEqual({
      [ids.table]: expect.objectContaining({
        orderId: dineIn.order.id,
        status: 'occupied',
        guests: 2,
      }),
    });
    // takeaway drops a stray table
    const t = await salesRepo.saveOrder(
      draft({ header: header({ tableId: sales.table2, guests: 3 }) }),
    );
    expect(t.order).toMatchObject({ tableId: null, guests: null });
    await expectOutboxValid();
  });

  it('enforces manager approval for discounts above the threshold', async () => {
    const disc = header({ discountType: 'percent', discountValue: 2000, discountReason: 'vip' });
    await expectCode(salesRepo.saveOrder(draft({ header: disc })), 'APPROVAL_REQUIRED');
    await expectCode(
      salesRepo.saveOrder(draft({ header: { ...disc, discountApprovedBy: cashier } })),
      'NOT_AN_APPROVER',
    );
    const ok = await salesRepo.saveOrder(
      draft({ header: { ...disc, discountApprovedBy: sales.manager } }),
    );
    expect(ok.order).toMatchObject({
      discountTotal: 300,
      total: 1200,
      discountApprovedBy: sales.manager,
    });
    // exactly 10 % needs no approval
    const ten = await salesRepo.saveOrder(
      draft({
        header: header({ discountType: 'percent', discountValue: 1000, discountReason: 'x' }),
      }),
    );
    expect(ten.order.discountTotal).toBe(150);
    await expectOutboxValid();
  });

  it('send / hold / resume / bill / reopen follow the status machine', async () => {
    const d = draft();
    const sent = await salesRepo.sendToKitchen(d);
    expect(sent.order.sentAt).not.toBeNull();
    expect(sent.lines[0]).toMatchObject({ kitchenStatus: 'new' });
    expect(sent.lines[0]!.sentAt).toBe(sent.order.sentAt);

    // a sent line is immutable (qty) but can be removed; new lines are pending
    await expectCode(
      salesRepo.saveOrder({ ...d, expectedVersion: 1, lines: [{ ...d.lines[0]!, qty: 3 }] }),
      'INVALID_TRANSITION',
    );
    const added = await salesRepo.saveOrder({
      ...d,
      expectedVersion: 1,
      lines: [d.lines[0]!, line({ lineNo: 2 })],
    });
    expect(added.lines.map((l) => l.kitchenStatus)).toEqual(['new', 'pending']);

    const held = await salesRepo.holdOrder({ ...d, expectedVersion: 2, lines: added.lines });
    expect(held.order).toMatchObject({ status: 'held', version: 3 });
    await expectCode(
      salesRepo.saveOrder({ ...d, expectedVersion: 3, lines: added.lines }),
      'INVALID_TRANSITION',
    );
    await expectCode(
      salesRepo.reopenOrder({ orderId: d.orderId, expectedVersion: 3 }),
      'INVALID_TRANSITION',
    );
    const resumed = await salesRepo.resumeOrder({ orderId: d.orderId, expectedVersion: 3 });
    expect(resumed.order).toMatchObject({ status: 'open', version: 4 });
    const billed = await salesRepo.billOrder({ ...d, expectedVersion: 4, lines: added.lines });
    expect(billed.order.status).toBe('billed');
    expect(billed.order.billedAt).not.toBeNull();
    const reopened = await salesRepo.reopenOrder({ orderId: d.orderId, expectedVersion: 5 });
    expect(reopened.order).toMatchObject({ status: 'open', billedAt: null, version: 6 });
    expect(await salesRepo.listOpenOrders()).toHaveLength(1);
    await expectOutboxValid();
    // all of it coalesced into one pending upsert
    expect(await outboxActions()).toEqual(['shift.open', 'order.upsert']);
  });

  it('cancel after a kitchen send needs a manager; refusals write nothing', async () => {
    const d = draft();
    await salesRepo.sendToKitchen(d);
    const before = await snapshot();
    const ref = { orderId: d.orderId, expectedVersion: 1, reason: 'burnt', userId: cashier };
    await expectCode(salesRepo.cancelOrder({ ...ref, approvedBy: null }), 'APPROVAL_REQUIRED');
    await expectCode(salesRepo.cancelOrder({ ...ref, approvedBy: cashier }), 'NOT_AN_APPROVER');
    await expectCode(
      salesRepo.cancelOrder({ ...ref, reason: '  ', approvedBy: sales.manager }),
      'REASON_REQUIRED',
    );
    expect(await snapshot()).toEqual(before);

    const c = await salesRepo.cancelOrder({ ...ref, approvedBy: sales.manager });
    expect(c.order).toMatchObject({
      status: 'cancelled',
      cancelReason: 'burnt',
      cancelApprovedBy: sales.manager,
      version: 2,
    });
    await expectCode(
      salesRepo.cancelOrder({ ...ref, expectedVersion: 2, approvedBy: sales.manager }),
      'INVALID_TRANSITION',
    );

    // never sent → no PIN needed, and a passed approver is not stored
    const u = await salesRepo.saveOrder(draft());
    const c2 = await salesRepo.cancelOrder({
      orderId: u.order.id,
      expectedVersion: 1,
      reason: 'changed mind',
      userId: cashier,
      approvedBy: sales.manager,
    });
    expect(c2.order.cancelApprovedBy).toBeNull();
    await expectOutboxValid();
  });
});

describe('settleOrder', () => {
  beforeEach(openShift);

  it('pays, auto-sends, issues the invoice and advances the chain in one op', async () => {
    const agg = await salesRepo.saveOrder(draft({ lines: [line({ unitPrice: 3780 })] }));
    const r = await salesRepo.settleOrder({
      orderId: agg.order.id,
      expectedVersion: 1,
      tenders: [
        { method: 'card', amount: 2000, reference: '4421' },
        { method: 'cash', amount: 2000 },
      ],
      userId: cashier,
    });
    expect(r.order.order).toMatchObject({ status: 'paid', version: 2 });
    expect(r.order.order.sentAt).not.toBeNull();
    expect(r.order.lines[0]!.kitchenStatus).toBe('new');
    expect(r.payments.map((p) => [p.method, p.amount, p.tendered, p.changeGiven])).toEqual([
      ['card', 2000, null, null],
      ['cash', 1780, 2000, 220],
    ]);
    expect(r.invoice).toMatchObject({
      type: 'simplified',
      counter: 1,
      invoiceNumber: 'P01-000001',
      previousHash: DEFAULT_PIH,
      total: 3780,
      orderId: agg.order.id,
    });
    expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 1, lastHash: r.invoice.hash });
    expect(await outboxActions()).toEqual(['shift.open', 'order.upsert', 'order.settle']);
    await expectOutboxValid();
    expect(await salesRepo.getInvoicesForOrder(agg.order.id)).toEqual([r.invoice]);
    expect(await salesRepo.listOpenOrders()).toEqual([]);
  });

  it('refuses incomplete payment, missing VAT number, approval gaps and bad states', async () => {
    const agg = await salesRepo.saveOrder(draft());
    const ref = { orderId: agg.order.id, expectedVersion: 1, userId: cashier };
    await expectCode(
      salesRepo.settleOrder({ ...ref, tenders: [{ method: 'cash', amount: 1000 }] }),
      'PAYMENT_INCOMPLETE',
    );
    await expectCode(
      salesRepo.settleOrder({ ...ref, expectedVersion: 5, tenders: [] }),
      'STALE_ORDER',
    );
    await db.tenant.toCollection().modify({ vatNumber: null });
    await expectCode(
      salesRepo.settleOrder({ ...ref, tenders: [{ method: 'cash', amount: 1500 }] }),
      'SELLER_VAT_MISSING',
    );
    await db.tenant.toCollection().modify({ vatNumber: '300000000000003' });
    const held = await salesRepo.holdOrder({
      ...draft(),
      orderId: agg.order.id,
      expectedVersion: 1,
      lines: agg.lines,
    });
    await expectCode(
      salesRepo.settleOrder({
        ...ref,
        expectedVersion: held.order.version,
        tenders: [{ method: 'cash', amount: 1500 }],
      }),
      'INVALID_TRANSITION',
    );
    expect(await db.invoices.count()).toBe(0);
    expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 0, lastHash: DEFAULT_PIH });
  });

  it('a zero-total order settles with no payment rows', async () => {
    const agg = await salesRepo.saveOrder(
      draft({
        header: header({
          discountType: 'percent',
          discountValue: 10000,
          discountReason: 'staff meal',
          discountApprovedBy: sales.manager,
        }),
      }),
    );
    expect(agg.order.total).toBe(0);
    const r = await salesRepo.settleOrder({
      orderId: agg.order.id,
      expectedVersion: 1,
      tenders: [],
      userId: cashier,
    });
    expect(r.payments).toEqual([]);
    expect(r.invoice.total).toBe(0);
    await expectOutboxValid();
  });

  it.each([
    ['issueInvoice throws', 'issue'],
    ['the invoice write hits a reused counter (unique index)', 'counter'],
    ['the outbox write fails (last step)', 'outbox'],
  ])('a failure mid-transaction (%s) writes nothing and keeps the chain', async (_label, kind) => {
    const agg = await salesRepo.saveOrder(draft());
    if (kind === 'counter') {
      // Lost chain state: a local invoice already holds counter 1.
      const other = await salesRepo.saveOrder(draft());
      const r = await salesRepo.settleOrder({
        orderId: other.order.id,
        expectedVersion: 1,
        tenders: [{ method: 'cash', amount: 1500 }],
        userId: cashier,
      });
      await setMeta('invoiceChain', { lastCounter: 0, lastHash: DEFAULT_PIH });
      expect(r.invoice.counter).toBe(1);
    }
    const before = await snapshot();
    if (kind === 'issue') {
      sharedOverrides.issueInvoice = () => {
        throw new RangeError('boom');
      };
    }
    if (kind === 'outbox') {
      vi.spyOn(db.outbox, 'add').mockImplementation((() =>
        Promise.reject(new Error('disk full'))) as never);
    }
    await expect(
      salesRepo.settleOrder({
        orderId: agg.order.id,
        expectedVersion: 1,
        tenders: [{ method: 'cash', amount: 2000 }],
        userId: cashier,
      }),
    ).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
    expect((await salesRepo.getOrder(agg.order.id))!.order).toMatchObject({
      status: 'open',
      version: 1,
    });
  });

  it('three offline sales get counters 1, 2, 3 with chained hashes', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const invoices: LocalInvoice[] = [];
    for (let i = 0; i < 3; i++) {
      const agg = await salesRepo.saveOrder(
        draft({ lines: [line({ unitPrice: 1000 * (i + 1) })] }),
      );
      const r = await salesRepo.settleOrder({
        orderId: agg.order.id,
        expectedVersion: 1,
        tenders: [{ method: 'cash', amount: 5000 }],
        userId: cashier,
      });
      invoices.push(r.invoice);
    }
    expect(invoices.map((i) => i.counter)).toEqual([1, 2, 3]);
    expect(invoices.map((i) => i.invoiceNumber)).toEqual([
      'P01-000001',
      'P01-000002',
      'P01-000003',
    ]);
    expect(invoices[0]!.previousHash).toBe(DEFAULT_PIH);
    expect(invoices[1]!.previousHash).toBe(invoices[0]!.hash);
    expect(invoices[2]!.previousHash).toBe(invoices[1]!.hash);
    expect(new Set(invoices.map((i) => i.hash)).size).toBe(3);
    expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 3, lastHash: invoices[2]!.hash });
    const rows = await db.outbox.orderBy(':id').toArray();
    expect(rows.map((r) => r.opId)).toEqual([...rows.map((r) => r.opId)].sort());
    expect(rows.filter((r) => r.action === 'settle')).toHaveLength(3);
    await expectOutboxValid();
    expect(await salesRepo.getUnsyncedCounts()).toEqual({ ops: 7, sales: 3 });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('refundOrder', () => {
  beforeEach(openShift);

  it('issues a credit note on the next counter with mirrored refund payments', async () => {
    const { agg } = await paidOrder(1500);
    const sale = (await salesRepo.getInvoicesForOrder(agg.order.id))[0]!;
    const ref = {
      orderId: agg.order.id,
      expectedVersion: 2,
      reason: 'wrong item',
      userId: cashier,
    };
    await expectCode(salesRepo.refundOrder({ ...ref, approvedBy: cashier }), 'NOT_AN_APPROVER');
    await expectCode(
      salesRepo.refundOrder({ ...ref, reason: ' ', approvedBy: sales.manager }),
      'REASON_REQUIRED',
    );

    const r = await salesRepo.refundOrder({ ...ref, approvedBy: sales.manager });
    expect(r.order.order).toMatchObject({ status: 'refunded', version: 3 });
    expect(r.creditNote).toMatchObject({
      type: 'credit_note',
      counter: 2,
      previousHash: sale.hash,
      originalInvoiceId: sale.id,
      approvedBy: sales.manager,
      creditReason: 'wrong item',
      total: 1500,
    });
    expect(r.payments).toEqual([
      expect.objectContaining({
        kind: 'refund',
        method: 'cash',
        amount: 1500,
        invoiceId: r.creditNote.id,
        tendered: null,
      }),
    ]);
    expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 2, lastHash: r.creditNote.hash });
    expect((await outboxActions()).slice(-1)).toEqual(['order.refund']);
    await expectOutboxValid();
    await expectCode(
      salesRepo.refundOrder({ ...ref, expectedVersion: 3, approvedBy: sales.manager }),
      'ALREADY_REFUNDED',
    );
    expect((await salesRepo.getInvoicesForOrder(agg.order.id)).map((i) => i.type)).toEqual([
      'simplified',
      'credit_note',
    ]);
  });

  it('a credit note takes the current shift, not the sale’s', async () => {
    const { agg } = await paidOrder();
    const s1 = (await salesRepo.getOpenShift())!;
    await db.shifts.update(s1.id, { status: 'closed' });
    const s2 = await openShift();
    const r = await salesRepo.refundOrder({
      orderId: agg.order.id,
      expectedVersion: 2,
      reason: 'late complaint',
      userId: cashier,
      approvedBy: sales.manager,
    });
    expect(r.creditNote.shiftId).toBe(s2.id);
    expect(r.payments[0]!.shiftId).toBe(s2.id);
    await expectOutboxValid();
  });
});

describe('reads and approvals', () => {
  beforeEach(openShift);

  it('lists shift orders newest first and builds the receipt input from Dexie', async () => {
    const a = await salesRepo.saveOrder(
      draft({ header: header({ type: 'dine_in', tableId: ids.table }) }),
    );
    const { agg } = await paidOrder();
    const shift = (await salesRepo.getOpenShift())!;
    expect((await salesRepo.listShiftOrders(shift.id)).map((x) => x.order.id)).toEqual([
      agg.order.id,
      a.order.id,
    ]);
    const inv = (await salesRepo.getInvoicesForOrder(agg.order.id))[0]!;
    expect(await salesRepo.getInvoice(inv.id)).toEqual(inv);
    const model = (await salesRepo.getReceiptModel(inv.id, { isCopy: true })) as unknown as {
      input?: Record<string, unknown>;
    };
    if (model.input) {
      // shared buildReceiptModel is still a stub: check what the repo assembled
      expect(model.input).toMatchObject({
        deviceCode: 'P01',
        isCopy: true,
        cashier: { nameAr: 'سارة', nameEn: 'Sara' },
        originalInvoice: null,
        tableName: null,
      });
      expect((model.input.payments as unknown[]).length).toBe(1);
    } else {
      // the real shared buildReceiptModel
      const real = model as unknown as ReceiptModel;
      expect(real).toMatchObject({
        kind: 'simplified',
        invoiceNumber: inv.invoiceNumber,
        orderNumber: `P01-${agg.order.ticketNo}`,
        qrPayload: inv.qrBase64,
        tableName: null,
      });
      expect(real.copyLabel).not.toBeNull();
      expect(real.payments).toHaveLength(1);
    }
    expect(await salesRepo.getReceiptModel(newId())).toBeUndefined();
  });

  it('verifies approver PINs locally', async () => {
    expect((await salesRepo.listApprovers()).map((u) => u.id)).toEqual([sales.manager]);
    expect(await salesRepo.verifyApproverPin(sales.manager, MANAGER_PIN)).toBe(true);
    expect(await salesRepo.verifyApproverPin(sales.manager, '0000')).toBe(false);
    expect(await salesRepo.verifyApproverPin(cashier, MANAGER_PIN)).toBe(false);
    expect(await salesRepo.verifyApproverPin(newId(), MANAGER_PIN)).toBe(false);
  });
});
