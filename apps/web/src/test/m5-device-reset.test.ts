import { DEFAULT_PIH, type OpResult } from '@diyaf/shared';
import {
  DeviceResetBlockedError,
  UnsyncedDataError,
  assertCanBindDevice,
  assertCanResetDevice,
  db,
  getMeta,
  resetDeviceData,
  setMeta,
} from '../db/dexie';
import { salesRepo } from '../db/repos/sales';
import { shiftRepo } from '../db/repos/shifts';
import { API_BASE } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { resetThisDevice } from '../sync/device-reset';
import { enqueueOp } from '../sync/outbox';
import { applyPull } from '../sync/pull';
import { pushOnce } from '../sync/push';
import { __resetReachabilityForTests } from '../sync/reachability';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { startSyncScheduler } from '../sync/scheduler';
import { useSyncStatus } from '../sync/status';
import { draft, seedSales } from './sales-fixtures';
import { TOKEN, emptyEntities, fullPull, ids, json } from './sync-fixtures';

/*
 * §14.6 / decision #119: "Reset this device". Refused (nothing written) while anything is
 * unsynced or a shift is open; otherwise one transaction wipes every store and every meta key
 * except legacyMigrated, then the in-memory state follows, and the device can register again.
 * The server revoke is the UI's job AFTER the wipe; its failure never undoes the wipe.
 */

type WireOp = { opId: string };

/** Idempotent push/pull server that records every request. */
function fakeServer() {
  const st = { up: true, applied: [] as WireOp[], calls: [] as { url: string; auth?: string }[] };
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
    st.calls.push({ url, auth });
    if (!st.up) throw new TypeError('Failed to fetch');
    if (url.startsWith('/api/v1/sync/pull')) {
      return json({
        cursor: 'v1:1',
        reset: false,
        serverTime: new Date().toISOString(),
        entities: emptyEntities(),
        tombstones: {},
      });
    }
    if (url === '/api/v1/sync/push') {
      const { ops } = JSON.parse(String(init.body)) as { ops: WireOp[] };
      const results: OpResult[] = ops.map((op) => {
        st.applied.push(op);
        return { opId: op.opId, status: 'applied' };
      });
      return json({ results, serverTime: new Date().toISOString() });
    }
    if (url.endsWith('/health')) return json({ status: 'ok', db: 'ok', version: 't', time: 'x' });
    throw new TypeError(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', fetch);
  return Object.assign(st, { fetch });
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

/** Balanced blind count (the drawer holds exactly `cash`), so no manager PIN is needed. */
async function closeShift(cash: number): Promise<void> {
  const shift = await salesRepo.getOpenShift();
  const p = await shiftRepo.previewClose(cash);
  expect(p.variance).toBe(0);
  await shiftRepo.closeShift({
    countedCash: p.countedCash,
    expectedCash: p.expectedCash,
    userId: ids.cashier,
    approvedBy: null,
  });
  expect((await db.shifts.get(shift!.id))!.status).toBe('closed');
}

/** A full day on the tablet: open, two sales, Z close, everything pushed. */
async function syncedDay(): Promise<void> {
  await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
  await sale();
  await sale(2000); // tendered 20 SAR for a 15 SAR order: 5 SAR change
  await closeShift(1500 + 1500);
  const server = fakeServer();
  expect(await pushOnce()).toMatchObject({ status: 'done', failed: 0, deferred: 0 });
  expect(await db.outbox.count()).toBe(0);
  vi.unstubAllGlobals();
  void server;
}

async function storeCounts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of db.tables) out[t.name] = await t.count();
  return out;
}

async function expectUntouched(before: Record<string, number>): Promise<void> {
  expect(await storeCounts()).toEqual(before);
  expect(await getMeta('deviceToken')).toBe(TOKEN);
  expect(useDeviceStore.getState().deviceToken).toBe(TOKEN);
}

const admin = { id: 'owner-1', role: 'owner', amr: 'pwd', email: 'o@x.sa' } as never;

beforeEach(async () => {
  __resetReachabilityForTests();
  await seedSales();
  setDeviceRevokedHandler(() => undefined);
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('reset blocked (nothing written)', () => {
  it('an unsynced outbox row (shift.open not pushed yet)', async () => {
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const before = await storeCounts();
    await expect(assertCanResetDevice()).rejects.toBeInstanceOf(UnsyncedDataError);
    const err = await resetDeviceData().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnsyncedDataError);
    expect((err as UnsyncedDataError).counts).toEqual({ outbox: 1 });
    await expectUntouched(before);
  });

  it('an unsynced sale: resetThisDevice refuses and the in-memory state is untouched', async () => {
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    await sale();
    expect(await salesRepo.getUnsyncedCounts()).toEqual({ ops: 3, sales: 1 });
    useSyncStatus.setState({ pending: 3, lastPushedAt: '2026-11-20T10:00:00.000Z' });
    useAuthStore.getState().setSession(null, { id: ids.cashier, amr: 'pin' } as never);
    const before = await storeCounts();

    await expect(resetThisDevice()).rejects.toBeInstanceOf(UnsyncedDataError);
    await expectUntouched(before);
    expect(await getMeta('invoiceChain')).toMatchObject({ lastCounter: 1 });
    expect(useSyncStatus.getState()).toMatchObject({ pending: 3 });
    expect(useAuthStore.getState().user?.id).toBe(ids.cashier);
  });

  it('a parked op in outboxFailed', async () => {
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const [row] = await db.outbox.toArray();
    await db.transaction('rw', db.outbox, db.outboxFailed, async () => {
      await db.outboxFailed.put({ ...row!, failedAt: new Date().toISOString() });
      await db.outbox.delete(row!.opId);
    });
    const err = await resetDeviceData().catch((e: unknown) => e);
    expect((err as UnsyncedDataError).counts).toEqual({ outboxFailed: 1 });
  });

  it('an open shift, even when everything is synced (OPEN_SHIFT)', async () => {
    const shift = await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    await sale();
    fakeServer();
    expect(await pushOnce()).toMatchObject({ status: 'done', acked: 3 });
    expect(await db.outbox.count()).toBe(0);
    const before = await storeCounts();

    const pre = await assertCanResetDevice().catch((e: unknown) => e);
    expect(pre).toBeInstanceOf(DeviceResetBlockedError);
    const err = await resetThisDevice().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DeviceResetBlockedError);
    expect(err).toMatchObject({ code: 'OPEN_SHIFT', shiftId: shift.id });
    await expectUntouched(before);
  });

  it('the guard is atomic: a commit racing the reset is never lost', async () => {
    const enqueue = () =>
      db.transaction('rw', db.outbox, () =>
        enqueueOp({
          entity: 'shift',
          action: 'open',
          payload: {
            id: '01900000-0000-7000-8000-0000000000ff',
            businessDate: '2026-11-20',
            openedBy: ids.cashier,
            openedAt: '2026-11-20T08:00:00.000Z',
            openingFloat: 0,
          },
        }),
      );
    const [reset] = await Promise.allSettled([resetDeviceData(), enqueue()]);
    // whichever commits first, the op survives: either the reset was refused, or it ran before
    expect(await db.outbox.count()).toBe(1);
    if (reset.status === 'rejected') expect(reset.reason).toBeInstanceOf(UnsyncedDataError);
  });
});

describe('reset success', () => {
  it('wipes every store and meta key (except legacyMigrated) and resets the in-memory state', async () => {
    await syncedDay();
    await setMeta('legacyMigrated', true);
    await setMeta('closeReveal', { shiftId: 's', firstCount: 1, revealedAt: 'x' });
    await setMeta('pushLease', { owner: 'tab', until: 1 });
    expect(await db.invoices.count()).toBe(2);
    expect(await db.users.count()).toBeGreaterThan(0);

    useAuthStore.getState().setSession('jwt-admin', admin);
    useSyncStatus.setState({
      revoked: true,
      pending: 0,
      failed: 0,
      lastPushedAt: 'x',
      lastPulledAt: 'y',
    });
    localStorage.setItem('diyaf.kds.station', 'st-1');
    localStorage.setItem('diyaf.pinlock.P01', '{"fails":3}');
    localStorage.setItem('diyaf.lang', 'en');
    localStorage.setItem('diyaf.pos.autoprint', '0');
    localStorage.setItem('diyaf.kds.muted', '1');
    const cachesDelete = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('caches', { delete: cachesDelete });
    const server = fakeServer();

    const res = await resetThisDevice();
    expect(res).toEqual({
      device: { id: ids.device, code: 'P01', name: 'Cashier 1', type: 'pos' },
    });

    const counts = await storeCounts();
    expect(Object.entries(counts).filter(([k, n]) => k !== 'meta' && n > 0)).toEqual([]);
    expect(await db.meta.toArray()).toEqual([{ key: 'legacyMigrated', value: true }]);
    expect(useDeviceStore.getState()).toMatchObject({ deviceToken: null, info: null });
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'jwt-admin' }); // admin kept
    expect(useSyncStatus.getState()).toMatchObject({
      revoked: false,
      pending: 0,
      failed: 0,
      lastPushedAt: null,
      lastPulledAt: null,
      error: null,
      pushError: null,
    });
    expect(cachesDelete).toHaveBeenCalledWith('diyaf-images');
    expect(localStorage.getItem('diyaf.kds.station')).toBeNull();
    expect(localStorage.getItem('diyaf.pinlock.P01')).toBeNull();
    expect(localStorage.getItem('diyaf.lang')).toBe('en');
    expect(localStorage.getItem('diyaf.pos.autoprint')).toBe('0');
    expect(localStorage.getItem('diyaf.kds.muted')).toBe('1');
    expect(server.fetch).not.toHaveBeenCalled(); // the wipe never needs the server
  });

  it('a PIN session is ended by the reset', async () => {
    await syncedDay();
    useAuthStore.getState().setSession(null, { id: ids.cashier, amr: 'pin' } as never);
    await resetThisDevice();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('leaves the device ready to register again: new code, fresh invoice chain and tickets', async () => {
    await syncedDay();
    expect(await getMeta('invoiceChain')).toMatchObject({ lastCounter: 2 });
    await resetThisDevice();

    await expect(assertCanBindDevice()).resolves.toBeUndefined();
    await useDeviceStore
      .getState()
      .register('dvt_p02', { id: 'dev-2', code: 'P02', name: 'Cashier 2', type: 'pos' });
    expect(await getMeta('deviceToken')).toBe('dvt_p02');

    // reference data comes back with a pull; then the new device sells from counter 1
    expect(await applyPull(fullPull(), { token: 'dvt_p02', sentCursor: null })).toMatchObject({
      status: 'applied',
    });
    await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
    const o = await salesRepo.saveOrder(draft());
    expect(o.order.ticketNo).toBe(1);
    const paid = await salesRepo.settleOrder({
      orderId: o.order.id,
      expectedVersion: o.order.version,
      tenders: [{ method: 'cash', amount: 1500 }],
      userId: ids.cashier,
    });
    expect(paid.invoice).toMatchObject({ counter: 1, previousHash: DEFAULT_PIH });
    expect(paid.invoice.invoiceNumber.startsWith('P02-')).toBe(true);
  });

  it('the scheduler idles after the reset and syncs again with the new token', async () => {
    await syncedDay();
    const server = fakeServer();
    const stop = startSyncScheduler({ intervalMs: 50, pushIntervalMs: 50 });
    try {
      await vi.waitFor(() => expect(server.calls.length).toBeGreaterThan(0));
      await resetThisDevice();
      await new Promise((r) => setTimeout(r, 50)); // let an in-flight request settle
      const n = server.calls.length;
      await new Promise((r) => setTimeout(r, 300)); // several ticks
      expect(server.calls.length).toBe(n); // no token: nothing is sent

      await useDeviceStore
        .getState()
        .register('dvt_p02', { id: 'dev-2', code: 'P02', name: 'Cashier 2', type: 'pos' });
      await vi.waitFor(() =>
        expect(server.calls.some((c) => c.auth === 'Bearer dvt_p02')).toBe(true),
      );
      expect(server.calls.slice(n).every((c) => c.auth === 'Bearer dvt_p02')).toBe(true);
    } finally {
      stop();
    }
  });

  it('a failed server revoke after the wipe never undoes it (wipe first, revoke second)', async () => {
    await syncedDay();
    const server = fakeServer();
    server.up = false; // the server can't be told
    vi.stubGlobal('caches', { delete: () => Promise.reject(new Error('quota')) });

    const { device } = await resetThisDevice(); // best-effort parts never throw
    // the UI's revoke (POST /devices/:id/revoke) fails afterwards
    await expect(
      fetch(`${API_BASE}/devices/${device!.id}/revoke`, { method: 'POST' }),
    ).rejects.toThrow();

    expect(await db.invoices.count()).toBe(0);
    expect(await getMeta('deviceToken')).toBeUndefined();
    expect(useDeviceStore.getState().deviceToken).toBeNull();
    await expect(assertCanBindDevice()).resolves.toBeUndefined();
  });

  it('with no binding at all it still wipes and returns device null', async () => {
    await db.outbox.clear();
    await useDeviceStore.getState().forget();
    expect(await resetThisDevice()).toEqual({ device: null });
    expect(await db.meta.count()).toBe(0);
  });
});
