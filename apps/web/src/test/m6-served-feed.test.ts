import {
  kdsTicketId,
  toOrderDraft,
  type KdsTicketDto,
  type KitchenOrderStatus,
  type Me,
  type OrderAggregate,
} from '@diyaf/shared';
import { db } from '../db/dexie';
import { kitchenRepo } from '../db/repos/kitchen';
import { salesRepo } from '../db/repos/sales';
import { useAuthStore } from '../stores/auth-store';
import {
  __resetKdsFeedForTests,
  bumpTicket,
  startKdsFeed,
  subscribeKdsNewTicket,
  useKdsFeed,
} from '../sync/kds-feed';
import {
  __resetKitchenFeedForTests,
  kitchenFeedIdle,
  startKitchenFeed,
  subscribeKitchenReady,
  type KitchenReadyNotice,
} from '../sync/kitchen-feed';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { draft, header, line, seedSales } from './sales-fixtures';
import { errorResponse, fakeSseFetch, flush, setOnline, type FakeStream } from './sse-stream';
import { ids, json, resetAll } from './sync-fixtures';

/*
 * M6 X2 "Served" (ARCHITECTURE §15.3, #130): servedAt flows from the snapshot and live events into
 * Dexie (POS) and the in-memory board (KDS), with no served toast and no duplicate ready toast.
 */

const T1 = '2026-11-19T12:03:00.000Z';
const T2 = '2026-11-19T12:09:00.000Z';
const T3 = '2026-11-19T12:12:00.000Z';
const iso = (ms: number) => new Date(ms).toISOString();

// ───────────────────────────── POS kitchen feed ─────────────────────────────

describe('POS: servedAt into Dexie', () => {
  async function sentOrder(): Promise<OrderAggregate> {
    return salesRepo.sendToKitchen(
      draft({
        lines: [line({ lineNo: 1 }), line({ lineNo: 2, stationId: null, itemId: ids.item2 })],
      }),
    );
  }

  /** Both lines ready at T2; servedAt per line (undefined = field absent, like a pre-M6 server). */
  function ready(
    agg: OrderAggregate,
    served: (string | null | undefined)[] = [],
  ): KitchenOrderStatus {
    const all = served.length === 2 && served.every((s) => !!s);
    return {
      orderId: agg.order.id,
      ticketLabel: `P01-${agg.order.ticketNo}`,
      tableId: null,
      state: 'ready',
      readyAt: T2,
      ...(all ? { servedAt: T3 } : {}),
      lines: [0, 1].map((i) => ({
        id: agg.lines[i]!.id,
        kitchenStatus: 'ready' as const,
        sentAt: agg.lines[i]!.sentAt,
        preparingAt: T1,
        readyAt: T2,
        ...(served[i] !== undefined ? { servedAt: served[i] } : {}),
      })),
    };
  }
  const preparing = (agg: OrderAggregate): KitchenOrderStatus => ({
    ...ready(agg),
    state: 'preparing',
    readyAt: null,
    lines: ready(agg).lines.map((l) => ({ ...l, kitchenStatus: 'preparing', readyAt: null })),
  });

  let f: ReturnType<typeof fakeSseFetch>;
  let notices: KitchenReadyNotice[];
  let release: () => void;
  async function start() {
    f = fakeSseFetch();
    notices = [];
    subscribeKitchenReady((n) => notices.push(n));
    release = startKitchenFeed();
    await flush();
  }
  async function emit(name: string, data: unknown) {
    f.last!.event(name, data);
    await flush();
    await kitchenFeedIdle();
  }

  beforeEach(async () => {
    __resetKitchenFeedForTests();
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    setDeviceRevokedHandler(() => undefined);
  });
  afterEach(() => {
    release?.();
    __resetKitchenFeedForTests();
    setOnline(true);
    vi.unstubAllGlobals();
  });

  it('snapshot copies servedAt silently: the badge shows Served, no toast', async () => {
    const agg = await sentOrder();
    await start();
    await emit('kitchen_snapshot', { orders: [ready(agg, [T3, T3])], serverTime: T3 });
    expect(notices).toEqual([]);
    const lines = await db.orderLines.where('orderId').equals(agg.order.id).sortBy('lineNo');
    expect(lines.map((l) => l.servedAt)).toEqual([T3, T3]);
    expect(await kitchenRepo.getOrderKitchenSummary(agg.order.id)).toMatchObject({
      state: 'ready',
      servedCount: 2,
      servedAt: T3,
    });
    // no order write, no version bump, no op
    const outboxBefore = await db.outbox.count();
    expect((await db.orders.get(agg.order.id))!.version).toBe(agg.order.version);
    await emit('kitchen_snapshot', { orders: [ready(agg, [T3, T3])], serverTime: T3 });
    expect(await db.outbox.count()).toBe(outboxBefore);
  });

  it('live: one ready toast; the later served event updates the badge with no second toast', async () => {
    const agg = await sentOrder();
    await start();
    await emit('kitchen_snapshot', { orders: [], serverTime: T1 });
    await emit('kitchen_status', preparing(agg));
    await emit('kitchen_status', ready(agg));
    await emit('kitchen_status', ready(agg)); // duplicate
    await emit('kitchen_status', ready(agg, [T3, null])); // one line served
    await emit('kitchen_status', ready(agg, [T3, T3])); // all served
    await emit('kitchen_status', ready(agg, [T3, T3])); // duplicate
    expect(notices.map((n) => n.orderId)).toEqual([agg.order.id]);
    expect(await kitchenRepo.getOrderKitchenSummary(agg.order.id)).toMatchObject({
      servedCount: 2,
      servedAt: T3,
    });
    // a reconnect snapshot with the same state is silent and writes nothing
    expect(await kitchenRepo.applyKitchenStatuses([ready(agg, [T3, T3])])).toEqual({
      becameReady: [],
      updatedLines: 0,
    });
  });

  it('an order that turns ready AND served in one event raises no ready toast', async () => {
    const agg = await sentOrder();
    await start();
    await emit('kitchen_status', preparing(agg));
    await emit('kitchen_status', ready(agg, [T3, T3]));
    expect(notices).toEqual([]);
    expect((await kitchenRepo.getOrderKitchenSummary(agg.order.id))!.servedAt).toBe(T3);
  });

  it('pre-M6 rows and events (servedAt absent) keep their shape; absent ≡ null', async () => {
    const agg = await sentOrder();
    await kitchenRepo.applyKitchenStatuses([ready(agg)]);
    const row = (await db.orderLines.get(agg.lines[0]!.id))!;
    expect('servedAt' in row).toBe(false);
    expect(await kitchenRepo.applyKitchenStatuses([ready(agg, [null, null])])).toMatchObject({
      updatedLines: 0,
    });
  });

  it('a later save from a stale cart keeps servedAt; a second round un-serves and toasts again', async () => {
    const agg = await sentOrder();
    await kitchenRepo.applyKitchenStatuses([ready(agg, [T3, T3])]);
    // the cart still holds the lines as loaded before the copy
    const more = await salesRepo.sendToKitchen({
      orderId: agg.order.id,
      expectedVersion: agg.order.version,
      header: header(),
      lines: [...toOrderDraft(agg).lines, line({ lineNo: 3 })],
      userId: ids.cashier,
    });
    expect(more.lines.map((l) => l.servedAt ?? null)).toEqual([T3, T3, null]);
    const op = (await db.outbox.orderBy(':id').last())!;
    expect((op.payload as OrderAggregate).lines[0]).toMatchObject({ servedAt: T3 });
    const summary = (await kitchenRepo.getOrderKitchenSummary(agg.order.id))!;
    expect(summary).toMatchObject({ state: 'new', servedAt: null });

    await start();
    const round2: KitchenOrderStatus = {
      ...ready(agg, [T3, T3]),
      servedAt: null,
      lines: [
        ...ready(agg, [T3, T3]).lines,
        {
          id: more.lines[2]!.id,
          kitchenStatus: 'ready',
          sentAt: more.lines[2]!.sentAt,
          preparingAt: T3,
          readyAt: T3,
        },
      ],
    };
    await emit('kitchen_status', round2);
    expect(notices.map((n) => n.orderId)).toEqual([agg.order.id]);
  });
});

// ───────────────────────────── KDS board ─────────────────────────────

describe('KDS: served tickets', () => {
  const orderId = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const lineId = (n: number, i: number) =>
    `01900000-0000-7000-8000-${String(n * 100 + i).padStart(12, '0')}`;
  const kitchenUser: Me = {
    id: ids.kitchen,
    tenantId: ids.tenant,
    branchId: ids.branch,
    role: 'kitchen',
    nameAr: 'طاهي',
    nameEn: 'Cook',
    email: null,
    deviceId: ids.device,
    amr: 'pin',
    tenant: { id: ids.tenant, nameAr: 'ضياف', nameEn: 'Diyaf' },
  };

  /** A ticket of order n, ready 1 min ago (clears in 4 min) unless lines say otherwise. */
  function ticket(n: number, lines: Partial<KdsTicketDto['lines'][number]>[] = [{}, {}]) {
    const now = Date.now();
    const sentAt = iso(now - 10 * 60_000);
    const readyAt = iso(now - 60_000);
    const ls = lines.map((l, i) => ({
      id: lineId(n, i + 1),
      lineNo: i + 1,
      itemId: ids.item,
      nameAr: 'شاورما',
      nameEn: 'Shawarma',
      qty: 1,
      note: null,
      modifiers: [],
      kitchenStatus: 'ready' as const,
      sentAt,
      preparingAt: sentAt,
      readyAt,
      ...l,
    }));
    const allReady = ls.every((l) => l.kitchenStatus === 'ready');
    const served = allReady && ls.every((l) => l.servedAt);
    const servedAt = served
      ? ls
          .map((l) => l.servedAt!)
          .sort()
          .at(-1)!
      : null;
    return {
      id: kdsTicketId(orderId(n), ids.station),
      orderId: orderId(n),
      stationId: ids.station,
      branchId: ids.branch,
      deviceId: ids.device,
      deviceCode: 'P01',
      ticketNo: n,
      ticketLabel: `P01-${n}`,
      orderType: 'dine_in' as const,
      orderStatus: 'open' as const,
      tableId: null,
      tableName: null,
      guests: null,
      customerName: null,
      orderNote: null,
      status: allReady ? ('ready' as const) : ('preparing' as const),
      sentAt,
      activeSince: sentAt,
      readyAt: allReady ? readyAt : null,
      paidAt: null,
      servedAt,
      clearAt: allReady ? (servedAt ?? iso(now + 4 * 60_000)) : null,
      lines: ls,
    } satisfies KdsTicketDto;
  }
  const snapshot = (tickets: KdsTicketDto[], recent: KdsTicketDto[] = []) => ({
    tickets,
    recent,
    serverTime: iso(Date.now()),
  });
  function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  let stream: FakeStream;
  let release: () => void;
  async function connect(responder?: Parameters<typeof fakeSseFetch>[0]) {
    const f = fakeSseFetch(responder);
    release = startKdsFeed();
    await flush();
    stream = f.last!;
    return f;
  }
  async function send(name: string, data: unknown) {
    stream.event(name, data);
    await flush();
  }
  const state = () => useKdsFeed.getState();

  beforeEach(async () => {
    __resetKdsFeedForTests();
    await resetAll();
    setDeviceRevokedHandler(() => undefined);
    useAuthStore.getState().setSession(null, kitchenUser);
  });
  afterEach(() => {
    release?.();
    __resetKdsFeedForTests();
    useAuthStore.getState().clear();
    vi.unstubAllGlobals();
  });

  it('snapshot: a served ticket sits in recall with its servedAt; live removal is silent', async () => {
    const sounds: string[] = [];
    subscribeKdsNewTicket((t) => sounds.push(t.id));
    await connect();
    const served = ticket(1, [
      { servedAt: iso(Date.now() - 30_000) },
      { servedAt: iso(Date.now() - 20_000) },
    ]);
    const live = ticket(2);
    await send('snapshot', snapshot([live], [served]));
    expect(state().recent[0]).toMatchObject({ id: served.id, servedAt: served.servedAt });
    expect(Object.keys(state().tickets)).toEqual([live.id]);

    const liveServed = ticket(2, [{ servedAt: iso(Date.now()) }, { servedAt: iso(Date.now()) }]);
    await send('ticket_removed', {
      ticketId: live.id,
      orderId: live.orderId,
      stationId: live.stationId,
      reason: 'cleared',
      ticket: liveServed,
    });
    expect(state().tickets).toEqual({});
    expect(state().recent.map((t) => t.id)).toEqual([live.id, served.id]);
    expect(sounds).toEqual([]);
  });

  it('bump served: optimistic stamp → recall at once; the server ticket replaces it', async () => {
    const reply = deferred<Response>();
    let body: unknown;
    await connect((_n, init, url) => {
      if (url.endsWith('/status')) {
        body = JSON.parse(String(init.body));
        return reply.promise;
      }
      return 'stream';
    });
    const t = ticket(1);
    await send('snapshot', snapshot([t]));
    const p = bumpTicket({ ticket: t, status: 'served' });
    await flush();
    expect(body).toEqual({ stationId: ids.station, status: 'served', userId: ids.kitchen });
    expect(state().tickets[t.id]).toBeUndefined();
    const opt = state().recent[0]!;
    expect(opt.id).toBe(t.id);
    expect(opt.servedAt).not.toBeNull();
    expect(opt.clearAt).toBe(opt.servedAt);
    expect(opt.lines.every((l) => l.servedAt === opt.servedAt)).toBe(true);

    const at = iso(Date.now() - 1_000);
    const server = ticket(1, [{ servedAt: at }, { servedAt: at }]);
    reply.resolve(json({ ticket: server, changedLineIds: [], serverTime: iso(Date.now()) }));
    expect(await p).toEqual(server);
    expect(state().recent).toEqual([server]);
    expect(state().tickets).toEqual({});
    // the stream's own removal afterwards changes nothing
    await send('ticket_removed', {
      ticketId: t.id,
      orderId: t.orderId,
      stationId: t.stationId,
      reason: 'cleared',
      ticket: server,
    });
    expect(state().recent).toEqual([server]);
  });

  it('a failed served bump puts the ticket back on the board', async () => {
    await connect((_n, _i, url) =>
      url.endsWith('/status') ? errorResponse(409, 'CONFLICT') : 'stream',
    );
    const t = ticket(1);
    await send('snapshot', snapshot([t]));
    await expect(bumpTicket({ ticket: t, status: 'served' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(state().tickets[t.id]).toEqual(t);
    expect(state().recent).toEqual([]);
  });

  it('per-line served stays on the board; lines that are not ready are never served', async () => {
    await connect((_n, _i, url) =>
      url.endsWith('/status') ? new Promise(() => undefined) : 'stream',
    );
    const t = ticket(1, [{}, { kitchenStatus: 'preparing', readyAt: null }]);
    await send('snapshot', snapshot([t]));
    void bumpTicket({ ticket: t, status: 'served', lineIds: [t.lines[0]!.id] });
    await flush();
    const opt = state().tickets[t.id]!;
    expect(opt.lines.map((l) => !!l.servedAt)).toEqual([true, false]);
    expect(opt.servedAt ?? null).toBeNull();
    expect(opt.clearAt).toBeNull();

    // a whole-ticket served on a ticket that is not all ready changes only the ready lines
    const t2 = ticket(2, [{ kitchenStatus: 'preparing', readyAt: null }]);
    await send('ticket', { ticket: t2 });
    void bumpTicket({ ticket: t2, status: 'served' });
    await flush();
    expect(state().tickets[t2.id]).toEqual(t2); // nothing to stamp: no optimistic change
  });

  it('a second round on a served ticket brings it back with one sound', async () => {
    const sounds: string[] = [];
    subscribeKdsNewTicket((t) => sounds.push(t.id));
    await connect();
    const at = iso(Date.now() - 10_000);
    const served = ticket(1, [{ servedAt: at }, { servedAt: at }]);
    await send('snapshot', snapshot([], [served]));
    const round2 = ticket(1, [
      { servedAt: at },
      { servedAt: at },
      { kitchenStatus: 'new', preparingAt: null, readyAt: null, sentAt: iso(Date.now()) },
    ]);
    const asNew = {
      ...round2,
      status: 'new' as const,
      servedAt: null,
      clearAt: null,
      readyAt: null,
    };
    await send('ticket', { ticket: asNew });
    await send('ticket', { ticket: asNew });
    expect(sounds).toEqual([asNew.id]);
    expect(state().tickets[asNew.id]).toEqual(asNew);
    expect(state().recent).toEqual([]);
  });
});
