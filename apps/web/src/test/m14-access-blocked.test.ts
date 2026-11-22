import bcrypt from 'bcryptjs';
import type { AccessBlockedCode } from '@diyaf/shared';
import { db, delMeta, getMeta, setMeta, type OutboxRow } from '../db/dexie';
import { salesRepo } from '../db/repos/sales';
import { pinLogin } from '../features/auth/pin-auth';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import {
  ACCESS_PROBE_INTERVAL_MS,
  __accessProbeRunningForTests,
  __resetAccessBlockedForTests,
  accessBlockedCode,
  markAccessBlocked,
  probeAccessNow,
  restoreAccessBlocked,
  watchAccessBlocked,
} from '../sync/access-blocked';
import { __resetKdsFeedForTests, bumpTicket, startKdsFeed, useKdsFeed } from '../sync/kds-feed';
import {
  __resetKitchenFeedForTests,
  startKitchenFeed,
  useKitchenFeedStatus,
} from '../sync/kitchen-feed';
import { pullOnce } from '../sync/pull';
import { pushBackoffState, pushOnce } from '../sync/push';
import { __resetReachabilityForTests } from '../sync/reachability';
import { isRevokedWithUnsyncedOps, setDeviceRevokedHandler } from '../sync/revoked';
import { resetSyncStatus, useSyncStatus } from '../sync/status';
import { draft, seedSales } from './sales-fixtures';
import { errorResponse, fakeSseFetch, flush, setOnline } from './sse-stream';
import { TOKEN, emptyEntities, ids, json } from './sync-fixtures';

/*
 * M14.3c (ARCHITECTURE §20.4, decision #159): a 403 TENANT_SUSPENDED / BRANCH_INACTIVE on any
 * device-token request blocks the tablet WITHOUT losing anything: binding, outbox, outboxFailed,
 * DEV/REF rows, invoice chain and PIN session are kept; push/pull pause (no attempts counted,
 * nothing parked, no backoff growth); the /device/me probe's 200 clears the block and pushes first.
 * A 401 still runs #118 unchanged.
 */

const PIN = '1234';

/** A scripted api: blocked → every route answers 403 <block>; lost → 401; otherwise normal. */
function fakeServer(initial: AccessBlockedCode | null = 'TENANT_SUSPENDED') {
  const server = { block: initial as AccessBlockedCode | null, lost: false };
  const paths: string[] = [];
  const f = fakeSseFetch((_n, init, url) => {
    const path = url.replace('/api/v1', '').split('?')[0]!;
    paths.push(path);
    if (server.lost) return errorResponse(401, 'UNAUTHENTICATED');
    if (server.block) return errorResponse(403, server.block);
    switch (path) {
      case '/kds/stream':
        return 'stream';
      case '/sync/push': {
        const body = JSON.parse(String(init.body)) as { ops: { opId: string }[] };
        return json({
          results: body.ops.map((o) => ({ opId: o.opId, status: 'applied' })),
          serverTime: new Date().toISOString(),
        });
      }
      case '/sync/pull':
        return json({
          cursor: 'v1:99',
          reset: false,
          serverTime: 'x',
          entities: emptyEntities(),
          tombstones: {},
        });
      case '/device/me':
        return json({ device: { id: ids.device } });
      default:
        return json({});
    }
  });
  return { server, paths, fetch: f.fetch, sse: f };
}

async function sale(): Promise<void> {
  const o = await salesRepo.saveOrder(draft());
  await salesRepo.settleOrder({
    orderId: o.order.id,
    expectedVersion: o.order.version,
    tenders: [{ method: 'cash', amount: 1500 }],
    userId: ids.cashier,
  });
}

interface Snapshot {
  outbox: OutboxRow[];
  failed: number;
  users: number;
  items: number;
  invoices: number;
  chain: unknown;
  cursor: unknown;
}

async function snapshot(): Promise<Snapshot> {
  return {
    outbox: await db.outbox.toArray(),
    failed: await db.outboxFailed.count(),
    users: await db.users.count(),
    items: await db.items.count(),
    invoices: await db.invoices.count(),
    chain: await getMeta('invoiceChain'),
    cursor: await getMeta('pullCursor'),
  };
}

/** Blocked with every local thing intact, the device still online, never revoked. */
async function expectBlockedAndKept(code: AccessBlockedCode, before: Snapshot): Promise<void> {
  expect(useSyncStatus.getState()).toMatchObject({
    blocked: code,
    revoked: false,
    online: true,
    reachable: true,
  });
  await vi.waitFor(async () => expect((await getMeta('accessBlocked'))?.code).toBe(code));
  expect(useDeviceStore.getState().deviceToken).toBe(TOKEN);
  expect(await getMeta('deviceToken')).toBe(TOKEN);
  expect(await getMeta('device')).toMatchObject({ id: ids.device });
  expect(await snapshot()).toEqual(before);
  expect(onRevoked).not.toHaveBeenCalled();
}

let onRevoked = vi.fn<() => void>();

beforeEach(async () => {
  __resetAccessBlockedForTests();
  __resetReachabilityForTests();
  __resetKitchenFeedForTests();
  __resetKdsFeedForTests();
  await seedSales();
  await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
  await sale();
  onRevoked = vi.fn<() => void>();
  setDeviceRevokedHandler(onRevoked);
});
afterEach(() => {
  __resetAccessBlockedForTests();
  __resetKitchenFeedForTests();
  __resetKdsFeedForTests();
  setDeviceRevokedHandler(() => undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('accessBlockedCode', () => {
  it('only a 403 with TENANT_SUSPENDED or BRANCH_INACTIVE', () => {
    expect(accessBlockedCode(new ApiError(403, 'TENANT_SUSPENDED', 'x'))).toBe('TENANT_SUSPENDED');
    expect(accessBlockedCode(new ApiError(403, 'BRANCH_INACTIVE', 'x'))).toBe('BRANCH_INACTIVE');
    expect(accessBlockedCode(new ApiError(403, 'FORBIDDEN', 'x'))).toBeNull();
    expect(accessBlockedCode(new ApiError(401, 'TENANT_SUSPENDED', 'x'))).toBeNull();
    expect(accessBlockedCode(new ApiError(401, 'UNAUTHENTICATED', 'x'))).toBeNull();
    expect(accessBlockedCode({ status: 403, code: 'TENANT_SUSPENDED' })).toBeNull();
    expect(accessBlockedCode(null)).toBeNull();
  });
});

describe('a 403 access code sets `blocked` and keeps everything', () => {
  it('pull: blocked, REF rows/cursor/binding/outbox/PIN session kept', async () => {
    useAuthStore.getState().setSession(null, { id: ids.cashier, amr: 'pin' } as never);
    const before = await snapshot();
    const { paths } = fakeServer('TENANT_SUSPENDED');

    expect(await pullOnce()).toEqual({ status: 'blocked', code: 'TENANT_SUSPENDED' });
    await expectBlockedAndKept('TENANT_SUSPENDED', before);
    expect(useSyncStatus.getState().error).toBeNull();
    expect(useAuthStore.getState().user).toMatchObject({ id: ids.cashier, amr: 'pin' });
    expect(__accessProbeRunningForTests()).toBe(true);

    // paused: no further pull request while blocked
    const n = paths.length;
    expect(await pullOnce()).toEqual({ status: 'skipped', reason: 'blocked' });
    expect(paths.length).toBe(n);
  });

  it('push: attempts unchanged, nothing parked, no backoff growth; later pushes send nothing', async () => {
    const before = await snapshot();
    expect(before.outbox.length).toBeGreaterThan(0);
    const { paths } = fakeServer('BRANCH_INACTIVE');

    expect(await pushOnce()).toEqual({ status: 'blocked', code: 'BRANCH_INACTIVE' });
    await expectBlockedAndKept('BRANCH_INACTIVE', before);
    expect(before.outbox.every((r) => r.attempts === 0)).toBe(true);
    expect(pushBackoffState()).toEqual({ failures: 0, retryAt: 0 });
    expect(useSyncStatus.getState()).toMatchObject({ pushError: null, pushing: false, failed: 0 });

    const n = paths.length;
    for (let i = 0; i < 5; i++) {
      expect(await pushOnce({ force: i % 2 === 0 })).toEqual({
        status: 'skipped',
        reason: 'blocked',
      });
    }
    expect(paths.length).toBe(n);
    expect(await snapshot()).toEqual(before);
  });

  it('a device that does not know yet keeps selling; those sales also wait (no request)', async () => {
    const { paths } = fakeServer('TENANT_SUSPENDED');
    await pushOnce();
    const n = paths.length;
    await sale(); // e.g. an order already on screen when the block landed
    expect(await pushOnce()).toEqual({ status: 'skipped', reason: 'blocked' });
    expect(paths.length).toBe(n);
    expect(await db.outboxFailed.count()).toBe(0);
    expect((await db.outbox.toArray()).every((r) => r.attempts === 0)).toBe(true);
  });

  it('pin-login (background upgrade): blocked, the local PIN session is kept', async () => {
    await db.users.update(ids.cashier, { pinHash: bcrypt.hashSync(PIN, 4) });
    const before = await snapshot();
    fakeServer('TENANT_SUSPENDED');
    await pinLogin(ids.cashier, PIN, { online: true });
    await vi.waitFor(() => expect(useSyncStatus.getState().blocked).toBe('TENANT_SUSPENDED'));
    await expectBlockedAndKept('TENANT_SUSPENDED', before);
    expect(useAuthStore.getState().user).toMatchObject({ id: ids.cashier, amr: 'pin' });
  });

  it('KDS bump: blocked, the error is rethrown', async () => {
    useAuthStore
      .getState()
      .setSession(null, { id: ids.kitchen, role: 'kitchen', amr: 'pin' } as never);
    const before = await snapshot();
    fakeServer('BRANCH_INACTIVE');
    await expect(
      bumpTicket({ ticket: { id: 't', orderId: 'o', stationId: ids.station }, status: 'ready' }),
    ).rejects.toMatchObject({ status: 403, code: 'BRANCH_INACTIVE' });
    await expectBlockedAndKept('BRANCH_INACTIVE', before);
  });

  it('POS kitchen stream and KDS stream: a 403 on connect blocks, never revokes', async () => {
    const before = await snapshot();
    fakeServer('TENANT_SUSPENDED');
    const release = startKitchenFeed();
    await flush(10);
    expect(useKitchenFeedStatus.getState().connection).toBe('unauthorized');
    await expectBlockedAndKept('TENANT_SUSPENDED', before);
    release();

    __resetAccessBlockedForTests();
    useSyncStatus.setState({ blocked: null });
    await delMeta('accessBlocked');
    fakeServer('BRANCH_INACTIVE');
    const releaseKds = startKdsFeed();
    await flush(10);
    expect(useKdsFeed.getState().connection).toBe('unauthorized');
    await expectBlockedAndKept('BRANCH_INACTIVE', before);
    releaseKds();
  });

  it('/device/me probe: a 403 keeps the block; a different code replaces the stored one', async () => {
    const before = await snapshot();
    const { server } = fakeServer('BRANCH_INACTIVE');
    markAccessBlocked('BRANCH_INACTIVE');
    await vi.waitFor(async () =>
      expect((await getMeta('accessBlocked'))?.code).toBe('BRANCH_INACTIVE'),
    );
    const at = (await getMeta('accessBlocked'))!.at;

    expect(await probeAccessNow()).toBe(false);
    expect(useSyncStatus.getState().blocked).toBe('BRANCH_INACTIVE');
    expect((await getMeta('accessBlocked'))!.at).toBe(at); // same code: untouched

    server.block = 'TENANT_SUSPENDED';
    expect(await probeAccessNow()).toBe(false);
    await expectBlockedAndKept('TENANT_SUSPENDED', before);
  });
});

describe('recovery: the probe’s 200 clears the block and pushes first', () => {
  it('clears state and meta, then push (drains the outbox in order) before pull', async () => {
    const { server, paths, fetch } = fakeServer('TENANT_SUSPENDED');
    await pushOnce();
    await sale();
    const queued = (await db.outbox.toArray()).map((r) => r.opId);
    expect(useSyncStatus.getState().blocked).toBe('TENANT_SUSPENDED');

    server.block = null; // reactivated in the console
    paths.length = 0;
    expect(await probeAccessNow()).toBe(true);

    expect(paths).toEqual(['/device/me', '/sync/push', '/sync/pull']);
    expect(useSyncStatus.getState()).toMatchObject({ blocked: null, pending: 0, failed: 0 });
    expect(await getMeta('accessBlocked')).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
    expect(await db.outboxFailed.count()).toBe(0);
    expect(await getMeta('pullCursor')).toBe('v1:99');
    expect(__accessProbeRunningForTests()).toBe(false);
    // the ops went out in creation (opId) order
    const call = fetch.mock.calls.findLast(([u]) => String(u).endsWith('/sync/push'))!;
    const pushed = JSON.parse(String(call[1]!.body)) as { ops: { opId: string }[] };
    expect(pushed.ops.map((o) => o.opId)).toEqual([...queued].sort());
  });

  it('the probe runs every 60 s and on tab visible while blocked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { server, paths } = fakeServer('TENANT_SUSPENDED');
    markAccessBlocked('TENANT_SUSPENDED');
    vi.advanceTimersByTime(ACCESS_PROBE_INTERVAL_MS - 1);
    expect(paths).toEqual([]);
    vi.advanceTimersByTime(1);
    await vi.waitFor(() => expect(paths).toEqual(['/device/me']));
    await flush();

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    server.block = null;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(useSyncStatus.getState().blocked).toBeNull());
    await vi.waitFor(() => expect(paths).toContain('/sync/pull'));
    expect(paths.slice(0, 3)).toEqual(['/device/me', '/device/me', '/sync/push']);
    expect(await db.outbox.count()).toBe(0);
  });

  it('feeds pause while blocked and reconnect once the block clears', async () => {
    const { server, sse } = fakeServer(null);
    const release = startKitchenFeed();
    await flush(10);
    expect(useKitchenFeedStatus.getState().connection).toBe('open');
    const first = sse.last!;

    server.block = 'TENANT_SUSPENDED';
    expect(await pushOnce()).toMatchObject({ status: 'blocked' });
    await flush(5);
    expect(first.aborted).toBe(true);
    expect(useKitchenFeedStatus.getState().connection).toBe('unauthorized');
    const streams = sse.streams.length;

    server.block = null;
    expect(await probeAccessNow()).toBe(true);
    await flush(10);
    expect(sse.streams.length).toBe(streams + 1);
    expect(useKitchenFeedStatus.getState().connection).toBe('open');
    release();
  });
});

describe('reload while blocked', () => {
  it('restores the gate offline with no request, then recovers on `online`', async () => {
    const { server, paths } = fakeServer('BRANCH_INACTIVE');
    await pushOnce();
    await vi.waitFor(async () => expect(await getMeta('accessBlocked')).toBeDefined());
    const ops = await db.outbox.count();

    // a reload: memory gone, Dexie kept, and the tablet comes back with no network
    __resetAccessBlockedForTests();
    resetSyncStatus();
    setOnline(false);
    try {
      paths.length = 0;
      await restoreAccessBlocked();
      expect(useSyncStatus.getState().blocked).toBe('BRANCH_INACTIVE');
      expect(paths).toEqual([]);
      expect(await pushOnce()).toEqual({ status: 'skipped', reason: 'blocked' });
      expect(await db.outbox.count()).toBe(ops);

      server.block = null;
      setOnline(true); // the window `online` event probes
      await vi.waitFor(() => expect(useSyncStatus.getState().blocked).toBeNull());
      await vi.waitFor(async () => expect(await db.outbox.count()).toBe(0));
      expect(paths[0]).toBe('/device/me');
      expect(paths[1]).toBe('/sync/push');
    } finally {
      setOnline(true);
    }
  });

  it('restore with no binding drops a stale block', async () => {
    await setMeta('accessBlocked', { code: 'TENANT_SUSPENDED', at: new Date().toISOString() });
    await delMeta('deviceToken');
    resetSyncStatus();
    await restoreAccessBlocked();
    expect(useSyncStatus.getState().blocked).toBeNull();
    expect(await getMeta('accessBlocked')).toBeUndefined();
  });

  it('another tab’s mark and clear are mirrored (meta watcher)', async () => {
    fakeServer('TENANT_SUSPENDED');
    const stop = watchAccessBlocked();
    try {
      await setMeta('accessBlocked', { code: 'BRANCH_INACTIVE', at: new Date().toISOString() });
      await vi.waitFor(() => expect(useSyncStatus.getState().blocked).toBe('BRANCH_INACTIVE'));
      expect(__accessProbeRunningForTests()).toBe(true);
      await delMeta('accessBlocked');
      await vi.waitFor(() => expect(useSyncStatus.getState().blocked).toBeNull());
      expect(__accessProbeRunningForTests()).toBe(false);
    } finally {
      stop();
    }
  });
});

describe('a 401 still runs #118 unchanged', () => {
  it('pull 401: revoke flow, never blocked', async () => {
    const { server } = fakeServer(null);
    server.lost = true;
    expect(await pullOnce()).toEqual({ status: 'revoked' });
    expect(onRevoked).toHaveBeenCalled();
    expect(useSyncStatus.getState()).toMatchObject({ revoked: true, blocked: null });
    expect(useDeviceStore.getState().deviceToken).toBeNull();
    expect(await isRevokedWithUnsyncedOps()).toBe(true); // outbox kept
  });

  it('probe 401 while blocked: the block is dropped and the revoke flow runs', async () => {
    const { server } = fakeServer('TENANT_SUSPENDED');
    await pushOnce();
    const ops = await db.outbox.count();
    server.lost = true;
    expect(await probeAccessNow()).toBe(false);
    expect(onRevoked).toHaveBeenCalled();
    expect(useSyncStatus.getState()).toMatchObject({ revoked: true, blocked: null });
    expect(await getMeta('accessBlocked')).toBeUndefined();
    expect(await db.outbox.count()).toBe(ops);
    expect(__accessProbeRunningForTests()).toBe(false);
  });

  it('a plain 403 FORBIDDEN is neither blocked nor revoked (existing push retry path)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(errorResponse(403, 'FORBIDDEN'))),
    );
    expect(await pushOnce()).toMatchObject({ status: 'error' });
    expect(useSyncStatus.getState()).toMatchObject({ blocked: null, revoked: false });
    expect(onRevoked).not.toHaveBeenCalled();
  });
});
