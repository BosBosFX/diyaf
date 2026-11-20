import bcrypt from 'bcryptjs';
import { db, getMeta } from '../db/dexie';
import { salesRepo } from '../db/repos/sales';
import { pinLogin } from '../features/auth/pin-auth';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { __resetKdsFeedForTests, bumpTicket, startKdsFeed } from '../sync/kds-feed';
import {
  __resetKitchenFeedForTests,
  startKitchenFeed,
  useKitchenFeedStatus,
} from '../sync/kitchen-feed';
import { pullOnce } from '../sync/pull';
import { pushOnce } from '../sync/push';
import { __resetReachabilityForTests } from '../sync/reachability';
import {
  handleDeviceRevoked,
  isDeviceAuthLost,
  isRevokedWithUnsyncedOps,
  setDeviceRevokedHandler,
} from '../sync/revoked';
import { useSyncStatus } from '../sync/status';
import { draft, seedSales } from './sales-fixtures';
import { errorResponse, fakeSseFetch, flush } from './sse-stream';
import { TOKEN, emptyEntities, fullPull, ids, json } from './sync-fixtures';

/*
 * §14.5 / decision #118: after `demo:reset` (or any deleted device row) the server answers a
 * device-token request with 401 UNAUTHENTICATED. That is handled exactly like 401 DEVICE_REVOKED:
 * binding cleared, outbox kept, /device-revoked, re-register when nothing is stuck.
 */

const unknownDevice = () => json({ error: { code: 'UNAUTHENTICATED', message: 'x' } }, 401);
const PIN = '1234';

let onRevoked = vi.fn<() => void>();

async function sale(): Promise<void> {
  const o = await salesRepo.saveOrder(draft());
  await salesRepo.settleOrder({
    orderId: o.order.id,
    expectedVersion: o.order.version,
    tenders: [{ method: 'cash', amount: 1500 }],
    userId: ids.cashier,
  });
}

/** Binding gone, REF data (PIN hashes) gone, PIN session ended, revoked screen requested. */
async function expectRevokedFlow(): Promise<void> {
  expect(onRevoked).toHaveBeenCalled();
  expect(useDeviceStore.getState()).toMatchObject({ deviceToken: null, info: null });
  expect(await getMeta('deviceToken')).toBeUndefined();
  expect(await getMeta('device')).toBeUndefined();
  expect(await db.users.count()).toBe(0);
  expect(useSyncStatus.getState()).toMatchObject({ revoked: true, reachable: true, online: true });
}

beforeEach(async () => {
  __resetReachabilityForTests();
  __resetKitchenFeedForTests();
  __resetKdsFeedForTests();
  await seedSales();
  onRevoked = vi.fn<() => void>();
  setDeviceRevokedHandler(onRevoked);
});
afterEach(() => {
  __resetKitchenFeedForTests();
  __resetKdsFeedForTests();
  setDeviceRevokedHandler(() => undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isDeviceAuthLost', () => {
  it('only a 401 DEVICE_REVOKED or UNAUTHENTICATED', () => {
    expect(isDeviceAuthLost(new ApiError(401, 'DEVICE_REVOKED', 'x'))).toBe(true);
    expect(isDeviceAuthLost(new ApiError(401, 'UNAUTHENTICATED', 'x'))).toBe(true);
    expect(isDeviceAuthLost(new ApiError(401, 'INVALID_CREDENTIALS', 'wrong PIN'))).toBe(false);
    expect(isDeviceAuthLost(new ApiError(401, 'TOKEN_EXPIRED', 'x'))).toBe(false);
    expect(isDeviceAuthLost(new ApiError(403, 'FORBIDDEN', 'x'))).toBe(false);
    expect(isDeviceAuthLost(new ApiError(500, 'UNAUTHENTICATED', 'x'))).toBe(false);
    expect(isDeviceAuthLost(new ApiError(0, 'NETWORK', 'x'))).toBe(false);
    expect(isDeviceAuthLost({ status: 401, code: 'UNAUTHENTICATED' })).toBe(false);
    expect(isDeviceAuthLost(null)).toBe(false);
  });
});

describe('unknown device token (401 UNAUTHENTICATED) → revoke flow', () => {
  it('pull: binding and staff hashes cleared, unsynced sales kept, re-bind blocked', async () => {
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    await sale();
    const ops = await db.outbox.count();
    useAuthStore.getState().setSession(null, { id: ids.cashier, amr: 'pin' } as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(unknownDevice())),
    );

    expect(await pullOnce()).toEqual({ status: 'revoked' });
    await expectRevokedFlow();
    expect(useAuthStore.getState().user).toBeNull();
    // fiscal data and the queue are never wiped by a lost binding
    expect(await db.outbox.count()).toBe(ops);
    expect(await db.invoices.count()).toBe(1);
    expect(await getMeta('invoiceChain')).toMatchObject({ lastCounter: 1 });
    expect(await isRevokedWithUnsyncedOps()).toBe(true);
    await expect(
      useDeviceStore
        .getState()
        .register('dvt_new', { id: 'd2', code: 'P01', name: 'x', type: 'pos' }),
    ).rejects.toMatchObject({ code: 'UNSYNCED_DATA' });
  });

  it('push: same flow, outbox kept untouched (attempts not counted)', async () => {
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    await sale();
    const before = await db.outbox.toArray();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(unknownDevice())),
    );
    expect(await pushOnce()).toEqual({ status: 'revoked' });
    await expectRevokedFlow();
    expect(await db.outbox.toArray()).toEqual(before);
    expect(await db.outboxFailed.count()).toBe(0);
  });

  it('a synced tablet recovers after a server reset: revoked → register again → fresh chain', async () => {
    // everything synced (outbox empty), then the DB is wiped and re-seeded under the tablet
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    await sale();
    await db.outbox.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(unknownDevice())),
    );
    expect(await pullOnce()).toEqual({ status: 'revoked' });
    await expectRevokedFlow();
    expect(await isRevokedWithUnsyncedOps()).toBe(false); // → "Register again"

    await useDeviceStore
      .getState()
      .register('dvt_after_reset', { id: 'd-new', code: 'P01', name: 'Cashier 1', type: 'pos' });
    expect(await db.invoices.count()).toBe(0); // the old DEV rows were on the old server
    expect(await getMeta('invoiceChain')).toBeUndefined(); // next invoice: counter 1 / DEFAULT_PIH
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json(fullPull()))),
    );
    expect(await pullOnce()).toMatchObject({ status: 'applied' });
    expect(useSyncStatus.getState().revoked).toBe(false);
  });

  it('pin-login (background): UNAUTHENTICATED runs the flow; INVALID_CREDENTIALS only refreshes', async () => {
    await db.users.update(ids.cashier, { pinHash: bcrypt.hashSync(PIN, 4) });
    const fetch = vi.fn((url: string) =>
      Promise.resolve(
        url === '/api/v1/auth/pin-login'
          ? json({ error: { code: 'INVALID_CREDENTIALS', message: 'x' } }, 401)
          : json({
              cursor: 'v1:9',
              reset: false,
              serverTime: 'x',
              entities: emptyEntities(),
              tombstones: {},
            }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    await pinLogin(ids.cashier, PIN, { online: true });
    await vi.waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/v1/sync/pull'))).toBe(true),
    );
    expect(onRevoked).not.toHaveBeenCalled();
    expect(useDeviceStore.getState().deviceToken).toBe(TOKEN);

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(unknownDevice())),
    );
    await pinLogin(ids.cashier, PIN, { online: true });
    await vi.waitFor(() => expect(onRevoked).toHaveBeenCalled());
    await expectRevokedFlow();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('KDS bump: UNAUTHENTICATED runs the flow and rethrows', async () => {
    useAuthStore
      .getState()
      .setSession(null, { id: ids.kitchen, role: 'kitchen', amr: 'pin' } as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(unknownDevice())),
    );
    await expect(
      bumpTicket({ ticket: { id: 't', orderId: 'o', stationId: ids.station }, status: 'ready' }),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    await vi.waitFor(() => expect(onRevoked).toHaveBeenCalled());
    await expectRevokedFlow();
  });

  it('POS kitchen stream and KDS stream: UNAUTHENTICATED on connect runs the flow', async () => {
    fakeSseFetch(() => errorResponse(401, 'UNAUTHENTICATED'));
    const release = startKitchenFeed();
    await flush(10);
    expect(useKitchenFeedStatus.getState().connection).toBe('unauthorized');
    await expectRevokedFlow();
    release();

    // KDS device, bound again
    onRevoked.mockClear();
    await db.outbox.clear();
    await useDeviceStore
      .getState()
      .register('dvt_kds', { id: 'kds-1', code: 'K01', name: 'Kitchen', type: 'kds' });
    useSyncStatus.setState({ revoked: false });
    const releaseKds = startKdsFeed();
    await flush(10);
    expect(onRevoked).toHaveBeenCalledTimes(1);
    expect(useDeviceStore.getState().deviceToken).toBeNull();
    releaseKds();
  });

  it('a stream with no token at all (never registered / just reset) does not run the flow', async () => {
    await handleDeviceRevoked(); // binding gone
    onRevoked.mockClear();
    const f = fakeSseFetch();
    const release = startKitchenFeed();
    await flush(10);
    expect(f.fetch).not.toHaveBeenCalled();
    expect(useKitchenFeedStatus.getState().connection).toBe('unauthorized');
    expect(onRevoked).not.toHaveBeenCalled();
    release();
  });

  it('other answers never run the flow: 403, our 500, 401 INVALID_CREDENTIALS, network', async () => {
    const answers = [
      () => Promise.resolve(json({ error: { code: 'FORBIDDEN', message: 'x' } }, 403)),
      () => Promise.resolve(json({ error: { code: 'INTERNAL', message: 'x' } }, 500)),
      () => Promise.resolve(json({ error: { code: 'INVALID_CREDENTIALS', message: 'x' } }, 401)),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ];
    for (const answer of answers) {
      vi.stubGlobal('fetch', vi.fn(answer));
      await expect(pullOnce()).rejects.toBeInstanceOf(ApiError);
    }
    expect(onRevoked).not.toHaveBeenCalled();
    expect(useDeviceStore.getState().deviceToken).toBe(TOKEN);
  });
});
