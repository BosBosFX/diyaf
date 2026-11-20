const pullOnce = vi.fn(() => Promise.resolve({ status: 'applied' }));
const pushOnce = vi.fn((_opts?: { force?: boolean }) =>
  Promise.resolve({ status: 'done', sent: 0, acked: 0, failed: 0, deferred: 0 }),
);
const pushThenPull = vi.fn(() => Promise.resolve({ status: 'done' }));
const order: string[] = [];
vi.mock('../sync/pull', () => ({
  pullOnce: () => {
    order.push('pull');
    return pullOnce();
  },
  hydrateSyncStatus: () => Promise.resolve(),
}));
vi.mock('../sync/push', () => ({
  pushOnce: (opts?: { force?: boolean }) => {
    order.push('push');
    return pushOnce(opts);
  },
  pushThenPull: () => pushThenPull(),
  resetPushBackoff: vi.fn(),
  setAutoPush: vi.fn(),
  hydratePushStatus: () => Promise.resolve(),
  watchSyncCounts: () => () => undefined,
}));

import { useDeviceStore } from '../stores/device-store';
import { startPullScheduler, startSyncScheduler } from '../sync/scheduler';
import { useSyncStatus } from '../sync/status';

/** Let the push → pull chain of a trigger settle (fake timers do not run microtasks). */
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('sync scheduler', () => {
  let stop: () => void = () => undefined;
  let visibility: DocumentVisibilityState = 'visible';

  beforeEach(() => {
    vi.useFakeTimers();
    pullOnce.mockClear();
    pushOnce.mockClear();
    pushThenPull.mockClear();
    order.length = 0;
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    useDeviceStore.setState({ deviceToken: null, info: null, loaded: true });
    useSyncStatus.setState({ pending: 0 });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('syncs as soon as a device token is loaded, not before, pushing before pulling', async () => {
    stop = startSyncScheduler();
    await flush();
    expect(pullOnce).not.toHaveBeenCalled();
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    await flush();
    expect(order).toEqual(['push', 'pull']);
    useDeviceStore.setState({ loaded: true }); // unrelated change
    await flush();
    expect(pullOnce).toHaveBeenCalledTimes(1);
  });

  it('syncs on start when registered, on `online` (forced), and every 60 s while visible', async () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    stop = startPullScheduler();
    await flush();
    expect(pullOnce).toHaveBeenCalledTimes(1);

    // offline → online (the combined flag turns true): sync now, forced
    window.dispatchEvent(new Event('offline'));
    await flush();
    expect(useSyncStatus.getState()).toMatchObject({ online: false, offlineReason: 'device' });
    expect(pullOnce).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(pullOnce).toHaveBeenCalledTimes(2);
    expect(pushOnce).toHaveBeenLastCalledWith({ force: true, background: true });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(pullOnce).toHaveBeenCalledTimes(3);

    visibility = 'hidden';
    await vi.advanceTimersByTimeAsync(120_000);
    expect(pullOnce).toHaveBeenCalledTimes(3);
  });

  it('pushes every 15 s only while ops are pending', async () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    stop = startSyncScheduler({ intervalMs: 10 * 60_000 });
    await flush();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(pushThenPull).not.toHaveBeenCalled();
    useSyncStatus.setState({ pending: 2 });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(pushThenPull).toHaveBeenCalledTimes(3);
  });

  it('does not tick while offline and stops cleanly', async () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    useSyncStatus.setState({ pending: 5 });
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    stop = startSyncScheduler();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(pullOnce).not.toHaveBeenCalled();
    expect(pushOnce).not.toHaveBeenCalled();
    expect(pushThenPull).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    stop();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(180_000);
    expect(pullOnce).not.toHaveBeenCalled();
    expect(pushThenPull).not.toHaveBeenCalled();
  });

  it('a second start replaces the first (no duplicate timers)', async () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    startSyncScheduler();
    stop = startSyncScheduler();
    await flush();
    pullOnce.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pullOnce).toHaveBeenCalledTimes(1);
  });
});
