vi.mock('@diyaf/shared', async (orig) =>
  (await import('./shared-fallback')).withSharedFallbacks(await orig()),
);

import { toOrderDraft, type KitchenOrderStatus, type OrderAggregate } from '@diyaf/shared';
import { db } from '../db/dexie';
import { kitchenRepo } from '../db/repos/kitchen';
import { salesRepo, type SaveOrderInput } from '../db/repos/sales';
import { useDeviceStore } from '../stores/device-store';
import {
  __resetKitchenFeedForTests,
  kitchenFeedIdle,
  startKitchenFeed,
  subscribeKitchenReady,
  useKitchenFeedStatus,
  type KitchenReadyNotice,
} from '../sync/kitchen-feed';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { draft, header, line, seedSales } from './sales-fixtures';
import { errorResponse, fakeSseFetch, flush, setOnline } from './sse-stream';
import { TOKEN, ids } from './sync-fixtures';

const cashier = ids.cashier;
const T0 = '2026-11-19T12:00:00.000Z';
const T1 = '2026-11-19T12:03:00.000Z';
const T2 = '2026-11-19T12:09:00.000Z';

/** A sent order with two lines (station + no station) and one unsent line. */
async function sentOrder(over: Partial<SaveOrderInput> = {}): Promise<OrderAggregate> {
  const a = line({ lineNo: 1 });
  const b = line({ lineNo: 2, stationId: null, itemId: ids.item2 });
  const sent = await salesRepo.sendToKitchen(draft({ lines: [a, b], ...over }));
  const c = line({ lineNo: 3 });
  return salesRepo.saveOrder({
    orderId: sent.order.id,
    expectedVersion: sent.order.version,
    header: header(),
    lines: [...toOrderDraft(sent).lines, c],
    userId: cashier,
  });
}

function status(
  agg: OrderAggregate,
  lines: {
    idx: number;
    kitchenStatus: 'new' | 'preparing' | 'ready' | 'pending';
    preparingAt?: string | null;
    readyAt?: string | null;
  }[],
): KitchenOrderStatus {
  const allReady = lines.every((l) => l.kitchenStatus === 'ready');
  return {
    orderId: agg.order.id,
    ticketLabel: `P01-${agg.order.ticketNo}`,
    tableId: agg.order.tableId,
    state: allReady ? 'ready' : lines.some((l) => l.kitchenStatus === 'new') ? 'new' : 'preparing',
    readyAt: allReady ? (lines[0]?.readyAt ?? null) : null,
    lines: lines.map((l) => ({
      id: agg.lines[l.idx]!.id,
      kitchenStatus: l.kitchenStatus,
      sentAt: agg.lines[l.idx]!.sentAt,
      preparingAt: l.preparingAt ?? null,
      readyAt: l.readyAt ?? null,
    })),
  };
}

const allReady = (agg: OrderAggregate) =>
  status(agg, [
    { idx: 0, kitchenStatus: 'ready', preparingAt: T1, readyAt: T2 },
    { idx: 1, kitchenStatus: 'ready', preparingAt: T1, readyAt: T2 },
  ]);

beforeEach(async () => {
  __resetKitchenFeedForTests();
  await seedSales();
  await salesRepo.openShift({ openingFloat: 0, userId: cashier });
  setDeviceRevokedHandler(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );
});
afterEach(() => {
  __resetKitchenFeedForTests();
  setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('kitchenRepo.applyKitchenStatuses', () => {
  it('copies server fields into sent lines only: no order write, no version bump, no op', async () => {
    const agg = await sentOrder();
    const orderBefore = await db.orders.get(agg.order.id);
    const outboxBefore = await db.outbox.toArray();
    const r = await kitchenRepo.applyKitchenStatuses([
      status(agg, [
        { idx: 0, kitchenStatus: 'preparing', preparingAt: T1 },
        { idx: 1, kitchenStatus: 'new' },
      ]),
    ]);
    expect(r).toEqual({ becameReady: [], updatedLines: 1 });
    expect(await db.orders.get(agg.order.id)).toEqual(orderBefore);
    expect(await db.outbox.toArray()).toEqual(outboxBefore);
    const l0 = (await db.orderLines.get(agg.lines[0]!.id))!;
    expect(l0).toEqual({
      ...agg.lines[0],
      kitchenStatus: 'preparing',
      preparingAt: T1,
      readyAt: null,
    });
    expect(await db.orderLines.get(agg.lines[1]!.id)).toEqual(agg.lines[1]);
    expect(await kitchenRepo.getOrderKitchenSummary(agg.order.id)).toMatchObject({
      state: 'new',
      sentCount: 2,
      readyCount: 0,
    });
  });

  it('reports orders that became ready (once), with label/table/readyAt', async () => {
    const agg = await sentOrder();
    const r = await kitchenRepo.applyKitchenStatuses([allReady(agg)]);
    expect(r).toEqual({
      updatedLines: 2,
      becameReady: [{ orderId: agg.order.id, ticketLabel: 'P01-1', tableId: null, readyAt: T2 }],
    });
    expect(await kitchenRepo.applyKitchenStatuses([allReady(agg)])).toEqual({
      becameReady: [],
      updatedLines: 0,
    });
    expect(await kitchenRepo.getOrderKitchenSummary(agg.order.id)).toEqual({
      state: 'ready',
      sentCount: 2,
      readyCount: 2,
      readyAt: T2,
      servedCount: 0,
      servedAt: null,
    });
  });

  it('ignores unknown orders and lines, unsent local lines and a server "pending"', async () => {
    const agg = await sentOrder();
    const unsent = agg.lines[2]!;
    const foreign: KitchenOrderStatus = {
      ...allReady(agg),
      orderId: '01900000-0000-7000-8000-0000000fffff',
    };
    const r = await kitchenRepo.applyKitchenStatuses([
      foreign,
      {
        ...allReady(agg),
        lines: [
          { id: unsent.id, kitchenStatus: 'ready', sentAt: T0, preparingAt: T1, readyAt: T2 },
          {
            id: '01900000-0000-7000-8000-0000000eeeee',
            kitchenStatus: 'ready',
            sentAt: T0,
            preparingAt: null,
            readyAt: T2,
          },
          {
            id: agg.lines[0]!.id,
            kitchenStatus: 'pending',
            sentAt: null,
            preparingAt: null,
            readyAt: null,
          },
        ],
      },
    ]);
    expect(r).toEqual({ becameReady: [], updatedLines: 0 });
    expect(await db.orderLines.where('orderId').equals(agg.order.id).sortBy('lineNo')).toEqual(
      agg.lines,
    );
    expect(await db.orderLines.count()).toBe(3);
  });

  it('a later local save keeps the copied kitchen fields (mergeLines), even from a stale cart', async () => {
    const agg = await sentOrder();
    await kitchenRepo.applyKitchenStatuses([allReady(agg)]);
    // the cart still holds the lines as loaded before the copy (kitchenStatus 'new')
    const saved = await salesRepo.holdOrder({
      orderId: agg.order.id,
      expectedVersion: agg.order.version,
      header: header(),
      lines: toOrderDraft(agg).lines,
      userId: cashier,
    });
    expect(saved.order.version).toBe(agg.order.version + 1);
    for (const i of [0, 1]) {
      expect(saved.lines[i]).toMatchObject({
        kitchenStatus: 'ready',
        preparingAt: T1,
        readyAt: T2,
      });
    }
    expect(saved.lines[2]).toMatchObject({ kitchenStatus: 'pending', sentAt: null });
    const op = (await db.outbox.orderBy(':id').last())!;
    expect((op.payload as OrderAggregate).lines[0]).toMatchObject({ kitchenStatus: 'ready' });
  });

  it('settle (auto-send) keeps copied fields and sends only the pending line', async () => {
    const agg = await sentOrder();
    await kitchenRepo.applyKitchenStatuses([allReady(agg)]);
    const res = await salesRepo.settleOrder({
      orderId: agg.order.id,
      expectedVersion: agg.order.version,
      tenders: [{ method: 'cash', amount: agg.order.total }],
      userId: cashier,
    });
    expect(res.order.lines.map((l) => l.kitchenStatus)).toEqual(['ready', 'ready', 'new']);
    // pay-first: still has a badge while the new round cooks
    expect((await kitchenRepo.getKitchenSummaries())[agg.order.id]).toMatchObject({ state: 'new' });
  });

  it('concurrent copy and local save serialise: neither loses the other’s fields', async () => {
    for (let round = 0; round < 6; round++) {
      const agg = await sentOrder();
      const save = salesRepo.saveOrder({
        orderId: agg.order.id,
        expectedVersion: agg.order.version,
        header: header({ note: `round ${round}` }),
        lines: toOrderDraft(agg).lines,
        userId: cashier,
      });
      const copy = kitchenRepo.applyKitchenStatuses([allReady(agg)]);
      // alternate which one is issued first
      const [saved] =
        round % 2 ? await Promise.all([save, copy]) : (await Promise.all([copy, save])).reverse();
      expect((saved as OrderAggregate).order.version).toBe(agg.order.version + 1);
      const stored = await salesRepo.getOrder(agg.order.id);
      expect(stored!.order.note).toBe(`round ${round}`);
      expect(stored!.lines.slice(0, 2).map((l) => [l.kitchenStatus, l.readyAt])).toEqual([
        ['ready', T2],
        ['ready', T2],
      ]);
      expect(stored!.order.version).toBe(agg.order.version + 1);
    }
  });

  it('getKitchenSummaries: open-shift orders that are active or paid; none for unsent', async () => {
    const sent = await sentOrder();
    const unsent = await salesRepo.saveOrder(draft());
    const cancelled = await salesRepo.saveOrder(draft());
    await salesRepo.cancelOrder({
      orderId: cancelled.order.id,
      expectedVersion: cancelled.order.version,
      reason: 'x',
      userId: cashier,
      approvedBy: null,
    });
    await kitchenRepo.applyKitchenStatuses([
      status(sent, [
        { idx: 0, kitchenStatus: 'ready', preparingAt: T1, readyAt: T2 },
        { idx: 1, kitchenStatus: 'preparing', preparingAt: T1 },
      ]),
    ]);
    const m = await kitchenRepo.getKitchenSummaries();
    expect(Object.keys(m).sort()).toEqual([sent.order.id, unsent.order.id].sort());
    expect(m[sent.order.id]).toMatchObject({ state: 'preparing', sentCount: 2, readyCount: 1 });
    expect(m[unsent.order.id]).toMatchObject({ state: 'none', sentCount: 0 });
    expect(
      await kitchenRepo.getOrderKitchenSummary('01900000-0000-7000-8000-0000000fffff'),
    ).toBeUndefined();
  });
});

describe('POS kitchen feed', () => {
  async function start() {
    const f = fakeSseFetch();
    const notices: KitchenReadyNotice[] = [];
    const unsub = subscribeKitchenReady((n) => notices.push(n));
    const release = startKitchenFeed();
    await flush();
    return { f, notices, release, unsub };
  }

  it('snapshot copies silently; live kitchen_status toasts once when an order becomes ready', async () => {
    const agg = await sentOrder();
    const { f, notices, release } = await start();
    expect(f.last!.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(f.calls[0]!.url).toBe('/api/v1/kds/stream?view=pos');
    expect(useKitchenFeedStatus.getState().connection).toBe('open');

    f.last!.event('hello', { serverTime: T0 });
    f.last!.event('kitchen_snapshot', { orders: [allReady(agg)], serverTime: T0 });
    await flush();
    await kitchenFeedIdle();
    expect(notices).toEqual([]);
    expect((await kitchenRepo.getOrderKitchenSummary(agg.order.id))!.state).toBe('ready');
    expect(useKitchenFeedStatus.getState().lastSnapshotAt).not.toBeNull();

    const other = await sentOrder();
    f.last!.event(
      'kitchen_status',
      status(other, [
        { idx: 0, kitchenStatus: 'preparing', preparingAt: T1 },
        { idx: 1, kitchenStatus: 'new' },
      ]),
    );
    f.last!.event('kitchen_status', allReady(other));
    f.last!.event('kitchen_status', allReady(other)); // duplicate event: no second toast
    f.last!.event('kitchen_status', { orderId: 'not-a-uuid' }); // invalid: ignored
    f.last!.send('event: kitchen_status\ndata: {broken\n\n');
    await flush();
    await kitchenFeedIdle();
    expect(notices).toEqual([
      {
        orderId: other.order.id,
        ticketLabel: `P01-${other.order.ticketNo}`,
        tableId: null,
        readyAt: T2,
      },
    ]);
    // the copy did not bump either order
    expect((await db.orders.get(other.order.id))!.version).toBe(other.order.version);
    release();
    expect(useKitchenFeedStatus.getState().connection).toBe('closed');
    expect(f.last!.aborted).toBe(true);
  });

  it('offline stops the stream; back online it reconnects and the snapshot resyncs silently', async () => {
    const agg = await sentOrder();
    const { f, notices, release } = await start();
    setOnline(false);
    expect(useKitchenFeedStatus.getState().connection).toBe('offline');
    expect(f.streams[0]!.aborted).toBe(true);

    // the kitchen finished while the POS was offline; the badge keeps its last state meanwhile
    expect((await kitchenRepo.getOrderKitchenSummary(agg.order.id))!.state).toBe('new');
    setOnline(true);
    await flush();
    expect(f.streams).toHaveLength(2);
    f.last!.event('kitchen_snapshot', { orders: [allReady(agg)], serverTime: T2 });
    await flush();
    await kitchenFeedIdle();
    expect((await kitchenRepo.getOrderKitchenSummary(agg.order.id))!.state).toBe('ready');
    expect(notices).toEqual([]); // catch-up never floods the cashier with toasts
    release();
  });

  it('is ref-counted (one stream per tab) and a no-op on a KDS device', async () => {
    const { f, release } = await start();
    const second = startKitchenFeed();
    await flush();
    expect(f.fetch).toHaveBeenCalledTimes(1);
    release();
    expect(f.last!.aborted).toBe(false);
    second();
    expect(f.last!.aborted).toBe(true);

    useDeviceStore.setState({ info: { id: ids.device, code: 'K01', name: 'KDS', type: 'kds' } });
    const noop = startKitchenFeed();
    await flush();
    expect(f.fetch).toHaveBeenCalledTimes(1);
    noop();
  });

  it('DEVICE_REVOKED on connect clears the binding (outbox kept)', async () => {
    await sentOrder();
    const pending = await db.outbox.count();
    const onRevoked = vi.fn();
    setDeviceRevokedHandler(onRevoked);
    fakeSseFetch(() => errorResponse(401, 'DEVICE_REVOKED'));
    const release = startKitchenFeed();
    await flush(10);
    expect(useKitchenFeedStatus.getState().connection).toBe('unauthorized');
    expect(onRevoked).toHaveBeenCalled();
    expect(useDeviceStore.getState().deviceToken).toBeNull();
    expect(await db.outbox.count()).toBe(pending);
    release();
  });
});
