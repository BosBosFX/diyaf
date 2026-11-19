const pullOnce = vi.fn(() => Promise.resolve({ status: 'applied' }));
vi.mock('../sync/pull', () => ({
  pullOnce: () => pullOnce(),
  hydrateSyncStatus: () => Promise.resolve(),
}));

import { useDeviceStore } from '../stores/device-store';
import { startPullScheduler } from '../sync/scheduler';

describe('pull scheduler', () => {
  let stop: () => void = () => undefined;
  let visibility: DocumentVisibilityState = 'visible';

  beforeEach(() => {
    vi.useFakeTimers();
    pullOnce.mockClear();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    useDeviceStore.setState({ deviceToken: null, info: null, loaded: true });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('pulls as soon as a device token is loaded, not before', () => {
    stop = startPullScheduler();
    expect(pullOnce).not.toHaveBeenCalled();
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    expect(pullOnce).toHaveBeenCalledTimes(1);
    useDeviceStore.setState({ loaded: true }); // unrelated change
    expect(pullOnce).toHaveBeenCalledTimes(1);
  });

  it('pulls on start when already registered, on `online`, and every 60 s while visible', () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    stop = startPullScheduler();
    expect(pullOnce).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('online'));
    expect(pullOnce).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(60_000);
    expect(pullOnce).toHaveBeenCalledTimes(3);

    visibility = 'hidden';
    vi.advanceTimersByTime(120_000);
    expect(pullOnce).toHaveBeenCalledTimes(3);
  });

  it('does not tick while offline and stops cleanly', () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    stop = startPullScheduler();
    vi.advanceTimersByTime(180_000);
    expect(pullOnce).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    stop();
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(180_000);
    expect(pullOnce).not.toHaveBeenCalled();
  });

  it('a second start replaces the first (no duplicate timers)', () => {
    useDeviceStore.setState({ deviceToken: 'dvt_1' });
    startPullScheduler();
    stop = startPullScheduler();
    pullOnce.mockClear();
    vi.advanceTimersByTime(60_000);
    expect(pullOnce).toHaveBeenCalledTimes(1);
  });
});
