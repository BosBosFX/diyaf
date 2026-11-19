vi.mock('@diyaf/shared', async (orig) =>
  (await import('./shared-fallback')).withSharedFallbacks(await orig()),
);

import { act, renderHook } from '@testing-library/react';
import { KDS_READY_CLEAR_MS, kdsTicketId, type KdsTicketDto, type Me } from '@diyaf/shared';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import {
  KDS_SWEEP_INTERVAL_MS,
  KdsBumpError,
  __resetKdsFeedForTests,
  buildKdsColumns,
  bumpTicket,
  recallTicket,
  startKdsFeed,
  subscribeKdsNewTicket,
  useKdsBoard,
  useKdsFeed,
  useKdsRecall,
} from '../sync/kds-feed';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { errorResponse, fakeSseFetch, flush, setOnline, type FakeStream } from './sse-stream';
import { TOKEN, ids, json, resetAll } from './sync-fixtures';

const STATION_B = '01900000-0000-7000-8000-0000000000b2';
const orderId = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const lineId = (n: number, i: number) =>
  `01900000-0000-7000-8000-${String(n * 100 + i).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();

type TicketOver = Partial<Omit<KdsTicketDto, 'id' | 'lines'>> & {
  n?: number;
  lines?: Partial<KdsTicketDto['lines'][number]>[];
};

/** A valid KdsTicketDto (order n, station), sent `ageMs` ago. */
function ticket(over: TicketOver = {}, ageMs = 60_000): KdsTicketDto {
  const n = over.n ?? 1;
  const stationId = over.stationId === undefined ? ids.station : over.stationId;
  const sentAt = iso(Date.now() - ageMs);
  const lines = (over.lines ?? [{}]).map((l, i) => ({
    id: lineId(n, i + 1),
    lineNo: i + 1,
    itemId: ids.item,
    nameAr: 'شاورما',
    nameEn: 'Shawarma',
    qty: 1,
    note: null,
    modifiers: [],
    kitchenStatus: 'new' as const,
    sentAt,
    preparingAt: null,
    readyAt: null,
    ...l,
  }));
  const { n: _n, lines: _l, ...rest } = over;
  return {
    orderId: orderId(n),
    stationId,
    branchId: ids.branch,
    deviceId: ids.device,
    deviceCode: 'P01',
    ticketNo: n,
    ticketLabel: `P01-${n}`,
    orderType: 'takeaway',
    orderStatus: 'open',
    tableId: null,
    tableName: null,
    guests: null,
    customerName: null,
    orderNote: null,
    status: 'new',
    sentAt,
    activeSince: sentAt,
    readyAt: null,
    paidAt: null,
    clearAt: null,
    ...rest,
    id: kdsTicketId(orderId(n), stationId),
    lines,
  };
}

/** A ready ticket whose clearAt is `clearInMs` from (server) now. */
function readyTicket(n: number, clearInMs: number, over: TicketOver = {}): KdsTicketDto {
  const readyAt = iso(Date.now() + clearInMs - KDS_READY_CLEAR_MS);
  return ticket({
    n,
    status: 'ready',
    readyAt,
    clearAt: iso(Date.parse(readyAt) + KDS_READY_CLEAR_MS),
    lines: [{ kitchenStatus: 'ready', preparingAt: readyAt, readyAt }],
    ...over,
  });
}

const hello = (offsetMs = 0) => ({
  serverTime: iso(Date.now() + offsetMs),
  deviceId: ids.device,
  deviceType: 'kds',
  branchId: ids.branch,
  pingIntervalMs: 20_000,
});

const snapshot = (tickets: KdsTicketDto[], recent: KdsTicketDto[] = []) => ({
  tickets,
  recent,
  serverTime: iso(Date.now()),
});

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

let stream: FakeStream;
async function connect(responder?: Parameters<typeof fakeSseFetch>[0]) {
  const f = fakeSseFetch(responder);
  const release = startKdsFeed();
  await flush();
  stream = f.last!;
  return { f, release };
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
});
afterEach(() => {
  __resetKdsFeedForTests();
  setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('KDS stream', () => {
  it('hello sets the server offset; snapshot REPLACES tickets and recent; no sound for snapshots', async () => {
    const sounds: string[] = [];
    subscribeKdsNewTicket((t) => sounds.push(t.id));
    const { f, release } = await connect();
    expect(f.calls[0]!.url).toBe('/api/v1/kds/stream?view=kds'); // even on a POS device
    expect(stream.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(state()).toMatchObject({ connection: 'open', synced: false });

    await send('hello', hello(90_000));
    expect(state().serverOffsetMs).toBeGreaterThan(89_000);
    expect(state().serverOffsetMs).toBeLessThan(91_000);

    const a = ticket({ n: 1 });
    const b = ticket({ n: 2 });
    const old = readyTicket(3, -60_000);
    await send('snapshot', snapshot([a, b], [old]));
    expect(Object.keys(state().tickets).sort()).toEqual([a.id, b.id].sort());
    expect(state().recent.map((t) => t.id)).toEqual([old.id]);
    expect(state().synced).toBe(true);

    const c = ticket({ n: 4 });
    await send('snapshot', snapshot([c]));
    expect(Object.keys(state().tickets)).toEqual([c.id]);
    expect(state().recent).toEqual([]);
    expect(sounds).toEqual([]);
    release();
    expect(state().connection).toBe('closed');
  });

  it('ticket events: new → sound; update → silent; second round → sound; invalid → ignored', async () => {
    const sounds: string[] = [];
    subscribeKdsNewTicket((t) => sounds.push(`${t.id}:${t.lines.length}`));
    await connect();
    await send('snapshot', snapshot([]));
    const t1 = ticket({ n: 1 });
    await send('ticket', { ticket: t1 });
    const preparing = ticket({
      n: 1,
      status: 'preparing',
      lines: [{ kitchenStatus: 'preparing', preparingAt: iso(Date.now()) }],
    });
    await send('ticket', { ticket: preparing });
    expect(state().tickets[t1.id]!.status).toBe('preparing');
    const round2 = ticket({
      n: 1,
      status: 'new',
      lines: [{ kitchenStatus: 'preparing', preparingAt: iso(Date.now()) }, {}],
    });
    await send('ticket', { ticket: round2 });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await send('ticket', { ticket: { ...t1, orderId: 'nope' } });
    stream.send('event: ticket\ndata: {oops\n\n');
    await send('unknown_event', { x: 1 });
    expect(sounds).toEqual([`${t1.id}:1`, `${t1.id}:2`]);
    expect(state().tickets[t1.id]!.lines).toHaveLength(2);
  });

  it('ticket_removed: paid/cleared → recall list; cancelled/removed → gone everywhere', async () => {
    await connect();
    const paid = readyTicket(1, 120_000);
    const cancelled = ticket({ n: 2 });
    const removed = readyTicket(3, -10_000);
    await send('snapshot', snapshot([paid, cancelled], [removed]));
    await send('ticket_removed', {
      ticketId: paid.id,
      orderId: paid.orderId,
      stationId: paid.stationId,
      reason: 'paid',
      ticket: { ...paid, paidAt: iso(Date.now()), clearAt: iso(Date.now()) },
    });
    await send('ticket_removed', {
      ticketId: cancelled.id,
      orderId: cancelled.orderId,
      stationId: cancelled.stationId,
      reason: 'cancelled',
      ticket: null,
    });
    await send('ticket_removed', {
      ticketId: removed.id,
      orderId: removed.orderId,
      stationId: removed.stationId,
      reason: 'removed',
      ticket: null,
    });
    await send('ticket_removed', {
      ticketId: 'unknown:none',
      orderId: orderId(99),
      stationId: null,
      reason: 'cancelled',
      ticket: null,
    });
    expect(state().tickets).toEqual({});
    expect(state().recent.map((t) => t.id)).toEqual([paid.id]);
  });

  it('auto-clears ready tickets at clearAt using SERVER time; recall shows one again for 5 min', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    await connect();
    // the server clock is 2 min ahead of the tablet
    await send('hello', hello(120_000));
    const soon = readyTicket(1, 60_000 + 120_000); // clears 60 s from server-now
    const due = readyTicket(2, 0); // already due at server-now
    const cooking = ticket({ n: 3 });
    await send('snapshot', snapshot([soon, due, cooking]));
    expect(Object.keys(state().tickets).sort()).toEqual([soon.id, cooking.id].sort());
    expect(state().recent.map((t) => t.id)).toEqual([due.id]);

    vi.advanceTimersByTime(55_000);
    expect(state().tickets[soon.id]).toBeDefined();
    vi.advanceTimersByTime(KDS_SWEEP_INTERVAL_MS + 5_000);
    expect(state().tickets[soon.id]).toBeUndefined();
    expect(state().recent.map((t) => t.id)).toEqual([soon.id, due.id]);
    expect(state().tickets[cooking.id]).toBeDefined();

    recallTicket(due.id);
    let cols = buildKdsColumns(state(), null);
    expect(cols.ready.map((t) => t.id)).toEqual([due.id]);
    expect(cols.new.map((t) => t.id)).toEqual([cooking.id]);
    vi.advanceTimersByTime(KDS_READY_CLEAR_MS + KDS_SWEEP_INTERVAL_MS);
    cols = buildKdsColumns(state(), null);
    expect(cols.ready).toEqual([]);
    expect(state().recalledUntil).toEqual({});
    recallTicket('not-in-recent');
    expect(state().recalledUntil).toEqual({});
  });

  it('station filter: that station + unassigned tickets; columns oldest first', () => {
    const now = Date.now();
    const a = ticket({ n: 1, activeSince: iso(now - 1_000) });
    const b = ticket({ n: 2, stationId: STATION_B, activeSince: iso(now - 9_000) });
    const none = ticket({ n: 3, stationId: null, activeSince: iso(now - 5_000) });
    const p = ticket({ n: 4, status: 'preparing', activeSince: iso(now - 2_000) });
    const s = {
      tickets: { [a.id]: a, [b.id]: b, [none.id]: none, [p.id]: p },
      recent: [],
      recalledUntil: {},
    };
    expect(buildKdsColumns(s, null).new.map((t) => t.ticketNo)).toEqual([2, 3, 1]);
    expect(buildKdsColumns(s, ids.station).new.map((t) => t.ticketNo)).toEqual([3, 1]);
    expect(buildKdsColumns(s, STATION_B).new.map((t) => t.ticketNo)).toEqual([2, 3]);
    expect(buildKdsColumns(s, STATION_B).preparing).toEqual([]);
    expect(buildKdsColumns(s, ids.station).preparing.map((t) => t.ticketNo)).toEqual([4]);
  });

  it('useKdsBoard starts one shared stream, filters without reconnecting, releases on unmount', async () => {
    const f = fakeSseFetch();
    const board = renderHook(({ s }) => useKdsBoard(s), {
      initialProps: { s: null as string | null },
    });
    const recall = renderHook(() => useKdsRecall(STATION_B));
    await act(() => flush());
    expect(f.fetch).toHaveBeenCalledTimes(1);
    stream = f.last!;
    const a = ticket({ n: 1 });
    const b = ticket({ n: 2, stationId: STATION_B });
    const r = readyTicket(3, -1_000, { stationId: STATION_B });
    await act(() => send('snapshot', snapshot([a, b], [r])));
    expect(board.result.current.synced).toBe(true);
    expect(board.result.current.columns.new).toHaveLength(2);
    board.rerender({ s: STATION_B });
    expect(board.result.current.columns.new.map((t) => t.id)).toEqual([b.id]);
    expect(recall.result.current.map((t) => t.id)).toEqual([r.id]);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    board.unmount();
    expect(stream.aborted).toBe(false);
    recall.unmount();
    expect(stream.aborted).toBe(true);
  });

  it('reconnect: synced goes false until the next snapshot, which replaces the stale board', async () => {
    const { f } = await connect();
    await send('snapshot', snapshot([ticket({ n: 1 })]));
    setOnline(false);
    expect(state()).toMatchObject({ connection: 'offline', synced: false });
    expect(Object.keys(state().tickets)).toHaveLength(1); // last state stays (greyed)
    setOnline(true);
    await flush();
    stream = f.last!;
    expect(state()).toMatchObject({ connection: 'open', synced: false });
    await send('snapshot', snapshot([ticket({ n: 2 })]));
    expect(Object.keys(state().tickets)).toEqual([ticket({ n: 2 }).id]);
    expect(state().synced).toBe(true);
  });

  it('401 DEVICE_REVOKED on the stream → handleDeviceRevoked()', async () => {
    const onRevoked = vi.fn();
    setDeviceRevokedHandler(onRevoked);
    await connect(() => errorResponse(401, 'DEVICE_REVOKED'));
    await flush();
    expect(state().connection).toBe('unauthorized');
    expect(state().error).toMatchObject({ code: 'DEVICE_REVOKED' });
    expect(onRevoked).toHaveBeenCalled();
    expect(useDeviceStore.getState().deviceToken).toBeNull();
  });
});

describe('bumpTicket', () => {
  function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('refuses before any request: OFFLINE, NO_SESSION, DEVICE_NOT_BOUND', async () => {
    const t = ticket();
    const f = fakeSseFetch();
    const code = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => (e instanceof KdsBumpError ? e.code : e),
      );
    expect(await code(bumpTicket({ ticket: t, status: 'preparing' }))).toBe('NO_SESSION');
    useAuthStore.getState().setSession(null, kitchenUser);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect(await code(bumpTicket({ ticket: t, status: 'preparing' }))).toBe('OFFLINE');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    useDeviceStore.setState({ deviceToken: null });
    expect(await code(bumpTicket({ ticket: t, status: 'preparing' }))).toBe('DEVICE_NOT_BOUND');
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('optimistic bump with the device token + userId; the server ticket replaces it', async () => {
    useAuthStore.getState().setSession(null, kitchenUser); // offline-started PIN session: no JWT
    const reply = deferred<Response>();
    let body: unknown;
    let headers: Record<string, string> = {};
    await connect((_n, init, url) => {
      if (url.endsWith('/status')) {
        body = JSON.parse(String(init.body));
        headers = init.headers as Record<string, string>;
        return reply.promise;
      }
      return 'stream';
    });
    const t = ticket({ n: 1, lines: [{}, {}] });
    await send('snapshot', snapshot([t]));

    const p = bumpTicket({ ticket: t, status: 'preparing', lineIds: [t.lines[0]!.id] });
    await flush();
    const opt = state().tickets[t.id]!;
    expect(opt.lines.map((l) => l.kitchenStatus)).toEqual(['preparing', 'new']);
    expect(opt.status).toBe('new');
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(body).toEqual({
      stationId: ids.station,
      status: 'preparing',
      lineIds: [t.lines[0]!.id],
      userId: ids.kitchen,
    });

    const server = ticket({
      n: 1,
      status: 'new',
      lines: [{ kitchenStatus: 'preparing', preparingAt: iso(Date.now()) }, {}],
    });
    reply.resolve(
      json({ ticket: server, changedLineIds: [t.lines[0]!.id], serverTime: iso(Date.now()) }),
    );
    expect(await p).toEqual(server);
    expect(state().tickets[t.id]).toEqual(server);
  });

  it('whole-ticket ready that is already past clearAt goes straight to the recall list', async () => {
    useAuthStore.getState().setSession(null, kitchenUser);
    const t = ticket({ n: 1 });
    const done = readyTicket(1, -1_000, { paidAt: iso(Date.now() - 500) });
    await connect((_n, _i, url) =>
      url.endsWith('/status')
        ? json({ ticket: done, changedLineIds: [t.lines[0]!.id], serverTime: iso(Date.now()) })
        : 'stream',
    );
    await send('snapshot', snapshot([t]));
    await bumpTicket({ ticket: t, status: 'ready' });
    expect(state().tickets[t.id]).toBeUndefined();
    expect(state().recent.map((x) => x.id)).toEqual([t.id]);
  });

  it('rolls the optimistic change back on failure and rethrows the ApiError', async () => {
    useAuthStore.getState().setSession(null, kitchenUser);
    await connect((_n, _i, url) =>
      url.endsWith('/status') ? errorResponse(403, 'FORBIDDEN') : 'stream',
    );
    const t = ticket({ n: 1 });
    await send('snapshot', snapshot([t]));
    const err = await bumpTicket({ ticket: t, status: 'ready' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('FORBIDDEN');
    expect(state().tickets[t.id]).toEqual(t);
  });

  it('never resurrects a ticket that a ticket_removed event deleted while the POST was in flight', async () => {
    useAuthStore.getState().setSession(null, kitchenUser);
    const reply = deferred<Response>();
    await connect((_n, _i, url) => (url.endsWith('/status') ? reply.promise : 'stream'));
    const t = ticket({ n: 1 });
    await send('snapshot', snapshot([t]));
    const p = bumpTicket({ ticket: t, status: 'preparing' });
    await flush();
    expect(state().tickets[t.id]!.status).toBe('preparing'); // optimistic
    await send('ticket_removed', {
      ticketId: t.id,
      orderId: t.orderId,
      stationId: t.stationId,
      reason: 'cancelled',
      ticket: null,
    });
    const prep = ticket({
      n: 1,
      status: 'preparing',
      lines: [{ kitchenStatus: 'preparing', preparingAt: iso(Date.now()) }],
    });
    reply.resolve(json({ ticket: prep, changedLineIds: [], serverTime: iso(Date.now()) }));
    expect(await p).toEqual(prep);
    expect(state().tickets).toEqual({});
    expect(state().recent).toEqual([]);
  });

  it('does not roll back over a newer stream event, nor regress it with a stale response', async () => {
    useAuthStore.getState().setSession(null, kitchenUser);
    const reply = deferred<Response>();
    await connect((_n, _i, url) => (url.endsWith('/status') ? reply.promise : 'stream'));
    const t = ticket({ n: 1 });
    await send('snapshot', snapshot([t]));
    const p = bumpTicket({ ticket: t, status: 'preparing' });
    await flush();
    // another KDS marked it ready meanwhile; the stream says so first
    const ready = readyTicket(1, 120_000);
    await send('ticket', { ticket: ready });
    const prep = ticket({
      n: 1,
      status: 'preparing',
      lines: [{ kitchenStatus: 'preparing', preparingAt: iso(Date.now()) }],
    });
    reply.resolve(json({ ticket: prep, changedLineIds: [], serverTime: iso(Date.now()) }));
    await p;
    expect(state().tickets[t.id]).toEqual(ready);
  });

  it('DEVICE_REVOKED on a bump clears the binding', async () => {
    useAuthStore.getState().setSession(null, kitchenUser);
    const onRevoked = vi.fn();
    setDeviceRevokedHandler(onRevoked);
    await connect((_n, _i, url) =>
      url.endsWith('/status') ? errorResponse(401, 'DEVICE_REVOKED') : 'stream',
    );
    const t = ticket({ n: 1 });
    await send('snapshot', snapshot([t]));
    await expect(bumpTicket({ ticket: t, status: 'preparing' })).rejects.toMatchObject({
      code: 'DEVICE_REVOKED',
    });
    await flush();
    expect(onRevoked).toHaveBeenCalled();
  });
});
