import type { OpResult } from '@diyaf/shared';
import { db, getMeta } from '../db/dexie';
import { salesRepo } from '../db/repos/sales';
import { pinLogin } from '../features/auth/pin-auth';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { KdsBumpError, bumpTicket } from '../sync/kds-feed';
import { pullOnce } from '../sync/pull';
import { PUSH_DEBOUNCE_MS, pushOnce } from '../sync/push';
import {
  PROBE_BACKOFF_MS,
  SYNC_TIMEOUTS,
  UPSTREAM_UNAVAILABLE,
  __probeStepForTests,
  __resetReachabilityForTests,
  isUnreachableError,
  probeDelayMs,
  probeNow,
  reportReachable,
  reportUnreachable,
  startReachability,
} from '../sync/reachability';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { startSyncScheduler } from '../sync/scheduler';
import { useSyncStatus } from '../sync/status';
import { draft, seedSales } from './sales-fixtures';
import { emptyEntities, ids, json, resetAll } from './sync-fixtures';

/*
 * §14.11 / decision #128: "server unreachable counts as offline".
 * online = navigator.onLine && reachable; unreachable = fetch failure, our timeout, or a
 * 502/503/504 without our error envelope. Every other answer (4xx incl. 401, enveloped 5xx) is
 * reachable. Recovery by a /health probe with backoff; sales keep queueing meanwhile.
 */

type WireOp = { opId: string; entity: string; action: string };
type Mode = 'up' | 'down' | 'gateway' | 'hang' | 'apply-then-hang';

/** A tiny idempotent server (push/pull/health) whose network can be cut in several ways. */
function fakeServer() {
  const st = {
    mode: 'up' as Mode,
    gatewayStatus: 502,
    stored: new Map<string, WireOp>(),
    /** Ops the server applied (each opId at most once: idempotency). */
    applied: [] as WireOp[],
    /** Every push batch received (including retries and lost responses). */
    pushBatches: [] as WireOp[][],
    pulls: 0,
    health: 0,
    signals: [] as (AbortSignal | undefined)[],
  };
  const hang = (init: RequestInit) =>
    new Promise<Response>((_, reject) =>
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      ),
    );
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    st.signals.push(init.signal ?? undefined);
    if (url.endsWith('/health')) st.health++;
    if (st.mode === 'down') throw new TypeError('Failed to fetch');
    if (st.mode === 'gateway') {
      return new Response('<html>Bad Gateway</html>', {
        status: st.gatewayStatus,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (st.mode === 'hang') return hang(init);
    if (url.endsWith('/health')) {
      return json({ status: 'ok', db: 'ok', version: 't', time: new Date().toISOString() });
    }
    if (url.startsWith('/api/v1/sync/pull')) {
      st.pulls++;
      return json({
        cursor: 'v1:1',
        reset: false,
        serverTime: new Date().toISOString(),
        entities: emptyEntities(),
        tombstones: {},
      });
    }
    if (url === '/api/v1/sync/push') {
      const body = JSON.parse(String(init.body)) as { ops: WireOp[] };
      st.pushBatches.push(body.ops);
      const results: OpResult[] = body.ops.map((op) => {
        if (st.stored.has(op.opId)) return { opId: op.opId, status: 'duplicate' };
        st.stored.set(op.opId, op);
        st.applied.push(op);
        return { opId: op.opId, status: 'applied' };
      });
      // committed on the server, but the answer never arrives (uplink cut mid-response)
      if (st.mode === 'apply-then-hang') return hang(init);
      return json({ results, serverTime: new Date().toISOString() });
    }
    throw new TypeError(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', fetch);
  return Object.assign(st, { fetch });
}

const status = () => useSyncStatus.getState();
const fakeTimers = () =>
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wait on real macrotasks (Dexie/fake-indexeddb uses setImmediate, which is never faked here). */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 2000 && !cond(); i++) await new Promise((r) => setImmediate(r));
  if (!cond()) throw new Error('condition not reached');
}

async function sale(amount = 1500): Promise<void> {
  const o = await salesRepo.saveOrder(draft());
  await salesRepo.settleOrder({
    orderId: o.order.id,
    expectedVersion: o.order.version,
    tenders: [{ method: 'cash', amount }],
    userId: ids.cashier,
  });
}

beforeEach(async () => {
  __resetReachabilityForTests();
  await resetAll();
  setDeviceRevokedHandler(() => undefined);
});
afterEach(() => {
  __resetReachabilityForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isUnreachableError', () => {
  it('status 0 NETWORK (incl. timeout) and un-enveloped 502–504 only; never a 4xx or our 5xx', () => {
    expect(isUnreachableError(new ApiError(0, 'NETWORK', 'Network error'))).toBe(true);
    expect(isUnreachableError(new ApiError(0, 'NETWORK', 'timeout'))).toBe(true);
    for (const s of [502, 503, 504]) {
      expect(isUnreachableError(new ApiError(s, UPSTREAM_UNAVAILABLE, 'x'))).toBe(true);
      expect(isUnreachableError(new ApiError(s, 'INTERNAL', 'enveloped'))).toBe(false);
    }
    expect(isUnreachableError(new ApiError(500, 'INTERNAL', 'x'))).toBe(false);
    expect(isUnreachableError(new ApiError(401, 'UNAUTHENTICATED', 'x'))).toBe(false);
    expect(isUnreachableError(new ApiError(401, 'DEVICE_REVOKED', 'x'))).toBe(false);
    expect(isUnreachableError(new ApiError(404, 'NOT_FOUND', 'x'))).toBe(false);
    expect(isUnreachableError(new ApiError(0, 'UNKNOWN', 'dexie'))).toBe(false);
    expect(isUnreachableError(new TypeError('x'))).toBe(false);
  });
});

describe('what counts as unreachable', () => {
  it('a fetch rejection → online=false, offlineReason=server (OS still online)', async () => {
    const server = fakeServer();
    server.mode = 'down';
    await expect(pullOnce()).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
    expect(status()).toMatchObject({ online: false, reachable: false, offlineReason: 'server' });
  });

  it('a pull that hangs times out after 15 s (aborted) → offline', async () => {
    const server = fakeServer();
    server.mode = 'hang';
    fakeTimers();
    const p = pullOnce();
    const settled = vi.fn();
    p.catch(settled);
    await until(() => server.fetch.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUTS.pullMs - 1);
    expect(settled).not.toHaveBeenCalled();
    expect(status().online).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).rejects.toMatchObject({ status: 0, code: 'NETWORK', message: 'timeout' });
    expect(server.signals[0]!.aborted).toBe(true);
    expect(status()).toMatchObject({ online: false, offlineReason: 'server' });
  });

  it('a push that hangs times out after 20 s; ops stay queued', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const server = fakeServer();
    server.mode = 'hang';
    fakeTimers();
    const p = pushOnce();
    await until(() => server.fetch.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUTS.pushMs - 1);
    expect(status().online).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({
      status: 'error',
      error: { code: 'NETWORK', message: 'timeout' },
    });
    expect(status()).toMatchObject({ online: false, offlineReason: 'server' });
    expect(await db.outbox.count()).toBe(1);
  });

  it.each([502, 503, 504])('an un-enveloped %i (edge/proxy) → offline', async (code) => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const server = fakeServer();
    server.mode = 'gateway';
    server.gatewayStatus = code;
    const r = await pushOnce();
    expect(r).toMatchObject({
      status: 'error',
      error: { status: code, code: UPSTREAM_UNAVAILABLE },
    });
    expect(status()).toMatchObject({ online: false, offlineReason: 'server' });
    expect(await db.outbox.count()).toBe(1);
  });

  it('our enveloped 500/503 and every 4xx are answers: never offline, and they end an outage', async () => {
    const answers: [number, string][] = [
      [500, 'INTERNAL'],
      [503, 'INTERNAL'],
      [400, 'VALIDATION_FAILED'],
      [401, 'TOKEN_EXPIRED'],
      [404, 'NOT_FOUND'],
      [429, 'RATE_LIMITED'],
    ];
    for (const [code, err] of answers) {
      reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
      expect(status().online).toBe(false);
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(json({ error: { code: err, message: err } }, code))),
      );
      await expect(pullOnce()).rejects.toMatchObject({ status: code, code: err });
      expect(status()).toMatchObject({ online: true, reachable: true, offlineReason: null });
    }
  });

  it('a 401 for an unknown device runs the revoke flow and leaves the server reachable', async () => {
    const onRevoked = vi.fn();
    setDeviceRevokedHandler(onRevoked);
    reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ error: { code: 'UNAUTHENTICATED', message: 'x' } }, 401))),
    );
    expect(await pullOnce()).toEqual({ status: 'revoked' });
    expect(onRevoked).toHaveBeenCalledTimes(1);
    expect(status()).toMatchObject({ revoked: true, reachable: true, online: true });
  });

  it('navigator.onLine=false wins as "device", and a failure then is not blamed on the server', async () => {
    const stop = startReachability(); // installs the OS online/offline listeners
    onTestFinished(stop);
    reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
    expect(status().offlineReason).toBe('server');
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const server = fakeServer();
    expect(await pullOnce()).toEqual({ status: 'skipped', reason: 'offline' });
    expect(status()).toMatchObject({ online: false, offlineReason: 'device' });
    expect(server.fetch).not.toHaveBeenCalled();

    reportReachable();
    expect(status()).toMatchObject({ online: false, reachable: true, offlineReason: 'device' });
    reportUnreachable(new ApiError(0, 'NETWORK', 'x')); // the OS explains it
    expect(status().reachable).toBe(true);
    window.dispatchEvent(new Event('offline'));
    expect(status()).toMatchObject({ online: false, offlineReason: 'device' });
    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(status()).toMatchObject({ online: true, offlineReason: null });
  });
});

describe('gating while unreachable', () => {
  it('background pull/push skip without a request; an explicit one still makes one attempt', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
    const server = fakeServer();
    expect(await pullOnce({ background: true })).toEqual({ status: 'skipped', reason: 'offline' });
    expect(await pushOnce({ background: true })).toEqual({ status: 'skipped', reason: 'offline' });
    expect(server.fetch).not.toHaveBeenCalled();

    // explicit (Retry, after a commit): one attempt, and its answer ends the outage
    expect(await pushOnce()).toMatchObject({ status: 'done', acked: 1 });
    expect(status()).toMatchObject({ online: true, offlineReason: null, pending: 0 });
    expect(await pullOnce()).toMatchObject({ status: 'applied' });
  });

  it('pin login stays local while unreachable; the background pin-login times out after 8 s', async () => {
    const bcrypt = (await import('bcryptjs')).default;
    await seedSales();
    await db.users.update(ids.cashier, { pinHash: bcrypt.hashSync('1234', 4) });
    const server = fakeServer();

    reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
    await pinLogin(ids.cashier, '1234');
    expect(useAuthStore.getState().user?.id).toBe(ids.cashier);
    expect(server.fetch).not.toHaveBeenCalled(); // no background call while offline

    reportReachable();
    server.mode = 'hang';
    fakeTimers();
    await pinLogin(ids.cashier, '1234');
    await until(() => server.fetch.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUTS.pinLoginMs);
    await until(() => status().online === false);
    expect(server.fetch).toHaveBeenCalledTimes(1);
    expect(server.signals[0]!.aborted).toBe(true);
    expect(status()).toMatchObject({ online: false, offlineReason: 'server' });
    expect(useAuthStore.getState().user?.id).toBe(ids.cashier); // the local session stands
    expect(useDeviceStore.getState().deviceToken).not.toBeNull();
  });

  it('a KDS bump refuses OFFLINE while the server is unreachable (no request)', async () => {
    useAuthStore.getState().setSession(null, {
      id: ids.kitchen,
      role: 'kitchen',
      amr: 'pin',
    } as never);
    const server = fakeServer();
    reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
    const err = await bumpTicket({
      ticket: { id: 't1', orderId: 'o1', stationId: ids.station },
      status: 'ready',
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KdsBumpError);
    expect((err as KdsBumpError).code).toBe('OFFLINE');
    expect(server.fetch).not.toHaveBeenCalled();
  });
});

describe('recovery', () => {
  it('probe backoff: 2 s, 4 s, 8 s, 16 s, then every 30 s; reset by `online` and tab visible', async () => {
    const server = fakeServer();
    server.mode = 'down';
    fakeTimers();
    const stop = startReachability();
    try {
      expect(PROBE_BACKOFF_MS).toEqual([2000, 4000, 8000, 16000, 30000]);
      expect([0, 1, 2, 3, 4, 5, 9].map(probeDelayMs)).toEqual([
        2000, 4000, 8000, 16000, 30000, 30000, 30000,
      ]);
      reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
      const at: number[] = [];
      let t = 0;
      for (let i = 0; i < 150; i++) {
        await vi.advanceTimersByTimeAsync(1000);
        t += 1000;
        while (at.length < server.health) at.push(t);
      }
      expect(at).toEqual([2000, 6000, 14000, 30000, 60000, 90000, 120000, 150000]);
      expect(server.fetch.mock.calls.every(([u]) => u === '/api/v1/health')).toBe(true);
      const [, init] = server.fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(init.cache).toBe('no-store');

      // `online` restarts the loop at once, then from 2 s again
      server.health = 0;
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
      expect(server.health).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(server.health).toBe(2);

      // tab becomes visible while unreachable → probe now
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(server.health).toBe(3);

      // the server answers: reachable, and the loop stops
      server.mode = 'up';
      await vi.advanceTimersByTimeAsync(30_000);
      expect(status()).toMatchObject({ online: true, reachable: true });
      const n = server.health;
      await vi.advanceTimersByTimeAsync(300_000);
      expect(server.health).toBe(n);
      expect(__probeStepForTests()).toBe(0);
    } finally {
      stop();
    }
  });

  it('a 200 that is not our health JSON (captive portal) does not count as reachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('<html>login</html>', { status: 200 }))),
    );
    reportUnreachable(new ApiError(0, 'NETWORK', 'x'));
    expect(await probeNow()).toBe(false);
    expect(status().reachable).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ status: 'ok', db: 'down', version: 't', time: 'x' }))),
    );
    expect(await probeNow()).toBe(true); // db down: the api still answered
    expect(status().online).toBe(true);
  });

  it('uplink cut → sales keep queueing (no hammering) → probe succeeds → push + pull, each op once', async () => {
    await seedSales();
    const server = fakeServer();
    const stop = startSyncScheduler({ intervalMs: 200, pushIntervalMs: 100 });
    try {
      await vi.waitFor(() => expect(server.pulls).toBeGreaterThan(0));
      server.mode = 'down'; // Wi-Fi up, internet gone

      await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
      await sale();
      await vi.waitFor(() => expect(status().offlineReason).toBe('server'));
      const syncCallsAtOutage = server.fetch.mock.calls.filter(([u]) => !u.endsWith('/health'));
      const pullsAtOutage = server.pulls;
      // more sales while unreachable: they succeed locally and queue, with gapless invoices
      await sale(2000);
      await sale(3000);
      const invoices = await db.invoices.toArray();
      expect(invoices.map((i) => i.counter).sort()).toEqual([1, 2, 3]);
      await sleep(PUSH_DEBOUNCE_MS + 600); // several pull/push ticks
      expect(status()).toMatchObject({ online: false, pending: 7 });
      const syncCalls = server.fetch.mock.calls.filter(([u]) => !u.endsWith('/health'));
      // only explicit post-commit attempts reach the network, never the background ticks
      expect(syncCalls.length - syncCallsAtOutage.length).toBeLessThanOrEqual(2);

      server.mode = 'up'; // uplink back: the next probe (≤ 2–4 s) recovers
      await vi.waitFor(() => expect(status().online).toBe(true), { timeout: 6000 });
      await vi.waitFor(() => expect(status().pending).toBe(0), { timeout: 3000 });
      expect(server.applied.map((o) => `${o.entity}.${o.action}`)).toEqual([
        'shift.open',
        'order.upsert',
        'order.settle',
        'order.upsert',
        'order.settle',
        'order.upsert',
        'order.settle',
      ]);
      expect(new Set(server.applied.map((o) => o.opId)).size).toBe(7);
      // the flip back also pulled (reference data refresh after the push)
      await vi.waitFor(() => expect(server.pulls).toBeGreaterThan(pullsAtOutage));
      expect(await getMeta('lastPushedAt')).toBeTruthy();
    } finally {
      stop();
    }
  }, 15_000);

  it('a push that timed out after the server applied it is retried as duplicate (never double-posted)', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    await sale();
    const server = fakeServer();
    server.mode = 'apply-then-hang';
    fakeTimers();
    const p = pushOnce();
    await until(() => server.fetch.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUTS.pushMs);
    expect(await p).toMatchObject({ status: 'error', error: { message: 'timeout' } });
    expect(server.applied).toHaveLength(3);
    expect(await db.outbox.count()).toBe(3);
    vi.useRealTimers();

    server.mode = 'up';
    expect(await pushOnce({ force: true })).toMatchObject({ status: 'done', acked: 3 });
    expect(server.applied).toHaveLength(3); // the retry answered `duplicate`
    expect(server.pushBatches).toHaveLength(2);
    expect(await db.outbox.count()).toBe(0);
    expect(status()).toMatchObject({ online: true, pending: 0 });
  });
});
