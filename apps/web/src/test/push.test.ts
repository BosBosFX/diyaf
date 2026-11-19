vi.mock('@diyaf/shared', async (orig) =>
  (await import('./shared-fallback')).withSharedFallbacks(await orig()),
);

import { PENDING_OPS_HEADER, type OpResult } from '@diyaf/shared';
import { db, getMeta, type OutboxRow } from '../db/dexie';
import { salesRepo } from '../db/repos/sales';
import { useDeviceStore } from '../stores/device-store';
import { enqueueOp, nextOpId, retryFailedOps } from '../sync/outbox';
import {
  PUSH_BACKOFF_MAX_MS,
  PUSH_DEBOUNCE_MS,
  PUSH_LEASE_MS,
  PUSH_LEASE_RENEW_MS,
  PUSH_POISON_LIMIT,
  backoffDelay,
  pushBackoffState,
  pushOnce,
} from '../sync/push';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { startSyncScheduler } from '../sync/scheduler';
import { useSyncStatus } from '../sync/status';
import { draft, line, sales, seedSales } from './sales-fixtures';
import { TOKEN, emptyEntities, ids, json, resetAll } from './sync-fixtures';

type WireOp = { opId: string; entity: string; action: string; payload: unknown; clientTs: string };
type Verdict = OpResult['status'] | undefined;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * In-memory /sync/push + /sync/pull. Idempotent like the real server: an opId it has stored
 * answers `duplicate`; the first `not_processed` stops the batch (every later op too).
 */
function fakeServer(
  opts: {
    verdict?: (op: WireOp) => Verdict;
    refuse?: (ops: WireOp[]) => Response | undefined;
    delayMs?: number;
    /** Apply the next N pushes, then fail the response (connection drop after commit). */
    loseResponses?: number;
    onPush?: (ops: WireOp[]) => Promise<void> | void;
  } = {},
) {
  const stored = new Map<string, WireOp>();
  const applied: WireOp[] = [];
  const pushes: { ops: WireOp[]; headers: Record<string, string> }[] = [];
  const pulls: Record<string, string>[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let lose = opts.loseResponses ?? 0;

  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (url.startsWith('/api/v1/sync/pull')) {
      pulls.push(headers);
      return json({
        cursor: 'v1:1',
        reset: false,
        serverTime: new Date().toISOString(),
        entities: emptyEntities(),
        tombstones: {},
      });
    }
    if (url !== '/api/v1/sync/push') throw new TypeError(`unexpected ${url}`);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      const body = JSON.parse(String(init?.body)) as { deviceId: string; ops: WireOp[] };
      pushes.push({ ops: body.ops, headers });
      if (opts.delayMs) await sleep(opts.delayMs);
      await opts.onPush?.(body.ops);
      const refused = opts.refuse?.(body.ops);
      if (refused) return refused;
      let stopped = false;
      const results: OpResult[] = body.ops.map((op) => {
        if (stopped) return { opId: op.opId, status: 'not_processed' };
        if (stored.has(op.opId)) return { opId: op.opId, status: 'duplicate' };
        const v = opts.verdict?.(op);
        if (v === 'not_processed') {
          stopped = true;
          return { opId: op.opId, status: 'not_processed' };
        }
        if (v === 'rejected') {
          return {
            opId: op.opId,
            status: 'rejected',
            error: { code: 'TOTALS_MISMATCH', message: 'lines[0].vat' },
          };
        }
        stored.set(op.opId, op);
        applied.push(op);
        return v === 'stale' || v === 'duplicate'
          ? { opId: op.opId, status: v, serverVersion: 9 }
          : { opId: op.opId, status: 'applied' };
      });
      if (lose > 0) {
        lose--;
        throw new TypeError('Failed to fetch'); // committed on the server, response lost
      }
      return json({ results, serverTime: new Date().toISOString() });
    } finally {
      inFlight--;
    }
  });
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    stored,
    applied,
    pushes,
    pulls,
    get maxInFlight() {
      return maxInFlight;
    },
  };
}

/** Enqueue n ops (each in its own transaction, like n repo commits). */
async function enqueueMany(n: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const row = await db.transaction('rw', db.outbox, () =>
      enqueueOp({
        entity: 'shift',
        action: 'open',
        payload: {
          id: `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`,
          businessDate: '2026-11-19',
          openedBy: ids.cashier,
          openedAt: '2026-11-19T10:00:00.000Z',
          openingFloat: i,
        },
      }),
    );
    out.push(row.opId);
  }
  return out;
}

function fakeLockManager() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request: <T>(name: string, cb: () => Promise<T>): Promise<T> => {
      const prev = tails.get(name) ?? Promise.resolve();
      const run = prev.then(() => cb());
      tails.set(
        name,
        run.catch(() => undefined),
      );
      return run;
    },
  };
}

function setLocks(locks: unknown) {
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
}

beforeEach(async () => {
  await resetAll();
  setDeviceRevokedHandler(() => undefined);
});
afterEach(() => {
  setLocks(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('outbox', () => {
  it('enqueueOp only runs inside a write transaction that includes the outbox', async () => {
    await expect(
      enqueueOp({ entity: 'order', action: 'upsert', payload: {} as never }),
    ).rejects.toThrow(/inside a Dexie rw transaction/);
    await expect(
      db.transaction('rw', db.meta, () =>
        enqueueOp({ entity: 'order', action: 'upsert', payload: {} as never }),
      ),
    ).rejects.toThrow(/inside a Dexie rw transaction/);
    expect(await db.outbox.count()).toBe(0);
  });

  it('opIds stay in commit order even when the clock goes backwards', () => {
    const future = nextOpId(undefined);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
    const later = nextOpId(future);
    expect(later > future).toBe(true);
    expect(later).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('pushOnce', () => {
  it('pushes in opId order, ≤ 50 per request, with auth and the pending-ops header', async () => {
    const opIds = await enqueueMany(120);
    const server = fakeServer();
    const r = await pushOnce();
    expect(r).toEqual({ status: 'done', sent: 120, acked: 120, failed: 0, deferred: 0 });
    expect(server.pushes.map((p) => p.ops.length)).toEqual([50, 50, 20]);
    expect(server.pushes.map((p) => p.headers[PENDING_OPS_HEADER])).toEqual(['120', '70', '20']);
    expect(server.pushes[0]!.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(server.applied.map((o) => o.opId)).toEqual(opIds);
    expect([...opIds].sort()).toEqual(opIds);
    expect(await db.outbox.count()).toBe(0);
    expect(useSyncStatus.getState()).toMatchObject({ pending: 0, failed: 0, pushError: null });
    expect(useSyncStatus.getState().lastPushedAt).not.toBeNull();
    expect(await getMeta('lastPushedAt')).toBe(useSyncStatus.getState().lastPushedAt);
    expect(server.pulls).toHaveLength(0); // the pull after a push is pushThenPull's job
  });

  it('applied/duplicate/stale delete, rejected parks, not_processed retries with backoff', async () => {
    const [a, b, c, d, e] = await enqueueMany(5);
    const verdicts: Record<string, Verdict> = {
      [b!]: 'duplicate',
      [c!]: 'stale',
      [d!]: 'rejected',
      [e!]: 'not_processed',
    };
    const server = fakeServer({ verdict: (op) => verdicts[op.opId] });
    vi.spyOn(Math, 'random').mockReturnValue(0);

    const r = await pushOnce();
    expect(r).toEqual({ status: 'done', sent: 5, acked: 3, failed: 1, deferred: 1 });
    expect((await db.outbox.toArray()).map((x) => x.opId)).toEqual([e]);
    expect(await db.outbox.get(e!)).toMatchObject({
      attempts: 1,
      lastError: { code: 'NOT_PROCESSED' },
    });
    expect(await db.outboxFailed.get(d!)).toMatchObject({
      lastError: { code: 'TOTALS_MISMATCH', message: 'lines[0].vat' },
    });
    expect(useSyncStatus.getState()).toMatchObject({ pending: 1, failed: 1 });
    expect(server.applied.map((o) => o.opId)).toEqual([a, b, c]);

    // inside the backoff window nothing is sent
    expect(pushBackoffState().failures).toBe(1);
    expect(await pushOnce()).toEqual({ status: 'skipped', reason: 'backoff' });
    expect(server.pushes).toHaveLength(1);

    delete verdicts[e!];
    expect(await pushOnce({ force: true })).toMatchObject({ status: 'done', acked: 1 });
    expect(await db.outbox.count()).toBe(0);
    expect(pushBackoffState()).toEqual({ failures: 0, retryAt: 0 });
  });

  it('exponential backoff with jitter, capped', () => {
    expect(backoffDelay(1, () => 0)).toBe(1000);
    expect(backoffDelay(1, () => 0.999)).toBeLessThanOrEqual(2000);
    expect(backoffDelay(3, () => 0)).toBe(4000);
    expect(backoffDelay(30, () => 0.999)).toBeLessThanOrEqual(PUSH_BACKOFF_MAX_MS);
    expect(backoffDelay(30, () => 0)).toBe(PUSH_BACKOFF_MAX_MS / 2);
  });

  it('offline → online: nothing is sent offline, transport errors keep the ops, then they go', async () => {
    const opIds = await enqueueMany(3);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const server = fakeServer();
    expect(await pushOnce()).toEqual({ status: 'skipped', reason: 'offline' });
    expect(server.fetch).not.toHaveBeenCalled();

    // the OS says online but the network is down
    onLine.mockReturnValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const r1 = await pushOnce();
    expect(r1).toMatchObject({ status: 'error', error: { code: 'NETWORK' } });
    expect(useSyncStatus.getState()).toMatchObject({ online: false, pending: 3 });
    expect((await db.outbox.toArray()).every((o) => o.attempts === 1)).toBe(true);
    const first = pushBackoffState();
    await pushOnce({ force: true });
    const second = pushBackoffState();
    expect(second.failures).toBe(2);

    const back = fakeServer();
    expect(await pushOnce({ force: true })).toMatchObject({ status: 'done', acked: 3 });
    expect(back.applied.map((o) => o.opId)).toEqual(opIds);
    expect(useSyncStatus.getState()).toMatchObject({ online: true, pending: 0, pushError: null });
    expect(first.failures).toBe(1);
  });

  it('a poisoned head op is parked after PUSH_POISON_LIMIT tries; the queue moves on', async () => {
    const [p, ...rest] = await enqueueMany(4);
    const server = fakeServer({ verdict: (op) => (op.opId === p ? 'not_processed' : undefined) });
    for (let i = 1; i < PUSH_POISON_LIMIT; i++) {
      expect(await pushOnce({ force: true })).toMatchObject({ deferred: 4 });
      expect(server.applied).toHaveLength(0); // order is kept while it may still be transient
    }
    const r = await pushOnce({ force: true });
    expect(r).toMatchObject({ status: 'done', acked: 3, failed: 1, deferred: 0 });
    expect(server.applied.map((o) => o.opId)).toEqual(rest);
    expect(await db.outboxFailed.get(p!)).toMatchObject({
      headFailures: PUSH_POISON_LIMIT,
      lastError: { code: 'RETRY_LIMIT' },
    });
    expect(useSyncStatus.getState()).toMatchObject({ pending: 0, failed: 1 });

    // once fixed, a parked op can be retried with the same opId (idempotent)
    expect(await retryFailedOps()).toBe(1);
    const fixed = fakeServer();
    await pushOnce({ force: true });
    expect(fixed.applied.map((o) => o.opId)).toEqual([p]);
  });

  it('a request the server refuses (400/413) is split down to the op that causes it', async () => {
    const opIds = await enqueueMany(6);
    const bad = opIds[3]!;
    const server = fakeServer({
      refuse: (ops) =>
        ops.some((o) => o.opId === bad)
          ? json({ error: { code: 'VALIDATION_FAILED', message: 'body' } }, 400)
          : undefined,
    });
    const r = await pushOnce();
    expect(r).toMatchObject({ status: 'done', acked: 5, failed: 1 });
    expect(server.applied.map((o) => o.opId)).toEqual(opIds.filter((x) => x !== bad));
    expect(server.pushes.map((p) => p.ops.length)).toEqual([6, 3, 3, 2, 1, 2]); // refused, ok, refused, refused, parked, ok
    expect(await db.outboxFailed.get(bad)).toMatchObject({
      lastError: { code: 'REQUEST_REJECTED' },
    });
  });

  it('a 404/5xx (endpoint missing, server down) never parks anything', async () => {
    await enqueueMany(2);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404))),
    );
    expect(await pushOnce()).toMatchObject({ status: 'error' });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ error: { code: 'INTERNAL', message: 'x' } }, 500))),
    );
    for (let i = 0; i < PUSH_POISON_LIMIT + 2; i++) await pushOnce({ force: true });
    expect(await db.outbox.count()).toBe(2);
    expect(await db.outboxFailed.count()).toBe(0);
  });

  it('DEVICE_REVOKED: binding cleared, outbox kept, unsynced sales counted', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const o = await salesRepo.saveOrder(draft());
    await salesRepo.settleOrder({
      orderId: o.order.id,
      expectedVersion: 1,
      tenders: [{ method: 'card', amount: 1500 }],
      userId: ids.cashier,
    });
    const onRevoked = vi.fn();
    setDeviceRevokedHandler(onRevoked);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(json({ error: { code: 'DEVICE_REVOKED', message: 'revoked' } }, 401)),
      ),
    );
    expect(await pushOnce()).toEqual({ status: 'revoked' });
    expect(onRevoked).toHaveBeenCalledTimes(1);
    expect(useSyncStatus.getState().revoked).toBe(true);
    expect(useDeviceStore.getState().deviceToken).toBeNull();
    expect(await getMeta('deviceToken')).toBeUndefined();
    expect(await db.outbox.count()).toBe(3);
    expect(await db.invoices.count()).toBe(1);
    expect(await salesRepo.getUnsyncedCounts()).toEqual({ ops: 3, sales: 1 });
    expect(await pushOnce({ force: true })).toEqual({ status: 'skipped', reason: 'no-device' });
  });

  it('an upsert coalesced while its predecessor is in flight is pushed next, never lost', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const d = draft();
    await salesRepo.saveOrder(d);
    let edited = false;
    const server = fakeServer({
      onPush: async (ops) => {
        if (!edited && ops.some((o) => o.action === 'upsert')) {
          edited = true; // the cashier edits the order while v1 is on the wire
          await salesRepo.saveOrder({
            ...d,
            expectedVersion: 1,
            lines: [line({ ...d.lines[0]!, qty: 2 })],
          });
        }
      },
    });
    await pushOnce();
    const versions = server.applied
      .filter((o) => o.action === 'upsert')
      .map((o) => (o.payload as { order: { version: number } }).order.version);
    expect(versions).toEqual([1, 2]);
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('one push in flight per device', () => {
  async function secondTab() {
    vi.resetModules();
    const push = await import('../sync/push');
    const store = await import('../stores/device-store');
    await store.useDeviceStore.getState().load();
    return push;
  }

  it('two tabs with Web Locks: never concurrent, every op sent once, in order', async () => {
    setLocks(fakeLockManager());
    const opIds = await enqueueMany(70);
    const server = fakeServer({ delayMs: 20 });
    const tabB = await secondTab();
    const [ra, rb] = await Promise.all([pushOnce(), tabB.pushOnce()]);
    expect(server.maxInFlight).toBe(1);
    expect(server.applied.map((o) => o.opId)).toEqual(opIds);
    expect(server.pushes.flatMap((p) => p.ops)).toHaveLength(70);
    const sent = [ra, rb].map((r) => (r.status === 'done' ? r.sent : -1)).sort((x, y) => x - y);
    expect(sent).toEqual([0, 70]);
  });

  it('two tabs without Web Locks (plain-http LAN): the Dexie lease keeps one pusher', async () => {
    setLocks(undefined);
    const opIds = await enqueueMany(5);
    const server = fakeServer({ delayMs: 20 });
    const tabB = await secondTab();
    const results = await Promise.all([pushOnce(), tabB.pushOnce()]);
    expect(server.maxInFlight).toBe(1);
    expect(server.applied.map((o) => o.opId)).toEqual(opIds);
    expect(results.map((r) => r.status).sort()).toEqual(['done', 'skipped']);
    expect(await getMeta('pushLease')).toBeUndefined(); // released
  });

  it('without Web Locks the lease is renewed during a long push and released after', async () => {
    setLocks(undefined);
    await enqueueMany(1);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetch = vi.fn(async () => {
      await gate; // a push that hangs on a slow network for > PUSH_LEASE_MS
      return json({ results: [], serverTime: new Date().toISOString() });
    });
    vi.stubGlobal('fetch', fetch);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });

    const a = pushOnce();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const first = (await getMeta('pushLease'))!;
    await vi.advanceTimersByTimeAsync(PUSH_LEASE_MS + PUSH_LEASE_RENEW_MS);
    await vi.waitFor(async () =>
      expect((await getMeta('pushLease'))!.until).toBeGreaterThan(Date.now()),
    );
    expect((await getMeta('pushLease'))!.owner).toBe(first.owner);

    // a second tab still sees the lease as held, well past the original expiry
    const tabB = await secondTab();
    expect(await tabB.pushOnce()).toEqual({ status: 'skipped', reason: 'busy' });
    expect(fetch).toHaveBeenCalledTimes(1);

    release();
    await a;
    expect(await getMeta('pushLease')).toBeUndefined();
    // no renewal timer survives the push
    await vi.advanceTimersByTimeAsync(PUSH_LEASE_RENEW_MS * 3);
    expect(await getMeta('pushLease')).toBeUndefined();
  });

  it('two pushes in one tab join a single flight', async () => {
    await enqueueMany(3);
    const server = fakeServer({ delayMs: 10 });
    await Promise.all([pushOnce(), pushOnce(), pushOnce()]);
    expect(server.maxInFlight).toBe(1);
    expect(server.pushes).toHaveLength(1);
  });
});

describe('crash and reload', () => {
  it('a crash between enqueue and push loses nothing; a lost response never double-posts', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    for (let i = 0; i < 2; i++) {
      const o = await salesRepo.saveOrder(draft());
      await salesRepo.settleOrder({
        orderId: o.order.id,
        expectedVersion: 1,
        tenders: [{ method: 'cash', amount: 2000 }],
        userId: ids.cashier,
      });
    }
    const before: OutboxRow[] = await db.outbox.orderBy(':id').toArray();
    const chain = await getMeta('invoiceChain');
    expect(before).toHaveLength(5);

    // "crash": the page dies before any push; a fresh page opens a new Dexie connection
    db.close();
    vi.resetModules();
    const fresh = {
      dexie: await import('../db/dexie'),
      push: await import('../sync/push'),
      store: await import('../stores/device-store'),
      repo: await import('../db/repos/sales'),
    };
    await fresh.store.useDeviceStore.getState().load();
    expect(await fresh.dexie.db.outbox.orderBy(':id').toArray()).toEqual(before);
    expect((await fresh.dexie.db.meta.get('invoiceChain'))?.value).toEqual(chain);

    // first push: the server commits, the response is lost
    const server = fakeServer({ loseResponses: 1 });
    expect(await fresh.push.pushOnce()).toMatchObject({
      status: 'error',
      error: { code: 'NETWORK' },
    });
    expect(await fresh.dexie.db.outbox.count()).toBe(5);

    // retry with the same opIds: the server answers duplicate, nothing is posted twice
    expect(await fresh.push.pushOnce({ force: true })).toMatchObject({ status: 'done', acked: 5 });
    expect(server.applied.map((o) => o.opId)).toEqual(before.map((o) => o.opId));
    expect(server.stored.size).toBe(5);
    expect(server.pushes.flatMap((p) => p.ops)).toHaveLength(10);
    expect(await fresh.dexie.db.outbox.count()).toBe(0);

    // the chain continues after the reload: next counter is 3
    const o = await fresh.repo.salesRepo.saveOrder(draft());
    const r = await fresh.repo.salesRepo.settleOrder({
      orderId: o.order.id,
      expectedVersion: 1,
      tenders: [{ method: 'cash', amount: 1500 }],
      userId: ids.cashier,
    });
    expect(r.invoice.counter).toBe(3);
    expect(r.invoice.previousHash).toBe((chain as { lastHash: string }).lastHash);
    fresh.dexie.db.close();
    await db.open();
  });
});

describe('scheduler: push and pull together', () => {
  it('offline sale → online event: pushes, then pulls; a later sale pushes on its own', async () => {
    await seedSales();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const server = fakeServer();
    const stop = startSyncScheduler();
    try {
      await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
      const o = await salesRepo.saveOrder(draft());
      await salesRepo.settleOrder({
        orderId: o.order.id,
        expectedVersion: 1,
        tenders: [{ method: 'cash', amount: 1500 }],
        userId: ids.cashier,
      });
      await sleep(PUSH_DEBOUNCE_MS + 50);
      expect(server.fetch).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(useSyncStatus.getState().pending).toBe(3));

      onLine.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => expect(server.applied).toHaveLength(3));
      expect(server.applied.map((x) => `${x.entity}.${x.action}`)).toEqual([
        'shift.open',
        'order.upsert',
        'order.settle',
      ]);
      await vi.waitFor(() => expect(server.pulls.length).toBeGreaterThan(0));
      expect(server.pulls[0]![PENDING_OPS_HEADER]).toBe('0');
      await vi.waitFor(() => expect(useSyncStatus.getState().pending).toBe(0));

      // online: a commit triggers a debounced push without any other trigger
      await salesRepo.saveOrder(draft({ header: { ...draft().header, discountApprovedBy: null } }));
      await vi.waitFor(() => expect(server.applied).toHaveLength(4), { timeout: 3000 });
    } finally {
      stop();
    }
  });

  it('the revoked screen data: stuck sales survive a revoke and re-bind stays blocked', async () => {
    await seedSales();
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const o = await salesRepo.saveOrder(draft());
    await salesRepo.settleOrder({
      orderId: o.order.id,
      expectedVersion: 1,
      tenders: [{ method: 'cash', amount: 1500 }],
      userId: ids.cashier,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ error: { code: 'DEVICE_REVOKED', message: 'x' } }, 401))),
    );
    await pushOnce();
    await expect(
      useDeviceStore
        .getState()
        .register('dvt_new', { id: sales.manager, code: 'P09', name: 'x', type: 'pos' }),
    ).rejects.toMatchObject({ code: 'UNSYNCED_DATA' });
    expect(await salesRepo.getUnsyncedCounts()).toEqual({ ops: 3, sales: 1 });
  });
});
