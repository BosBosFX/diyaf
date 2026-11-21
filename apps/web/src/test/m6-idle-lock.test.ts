import type { Me } from '@diyaf/shared';
import {
  __resetRepoBusyForTests,
  isRepoBusy,
  trackRepoMutation,
  whenRepoIdle,
} from '../db/repos/busy';
import { salesRepo } from '../db/repos/sales';
import { shiftRepo } from '../db/repos/shifts';
import {
  IDLE_CHECK_INTERVAL_MS,
  PIN_SESSION_IDLE_MS,
  PIN_SESSION_KEY,
  __resetPinSessionForTests,
  installPinSessionPersistence,
  registerBeforeIdleLock,
  startIdleLock,
} from '../features/auth/pin-session';
import { useAuthStore } from '../stores/auth-store';
import { seedSales } from './sales-fixtures';
import { ids } from './sync-fixtures';

/*
 * M6 X1 item 9 (#136): idle auto-lock of running POS screens. Fake timers; no Dexie in the lock
 * path (logout of a PIN session is memory + sessionStorage only).
 */

const MIN = 60_000;

const me = (over: Partial<Me> = {}): Me => ({
  id: ids.cashier,
  tenantId: ids.tenant,
  branchId: ids.branch,
  role: 'cashier',
  nameAr: 'سارة',
  nameEn: 'Sara',
  email: null,
  deviceId: ids.device,
  amr: 'pin',
  tenant: { id: ids.tenant, nameAr: 'ضياف', nameEn: 'Diyaf' },
  ...over,
});

let location = { pathname: '/pos/tables', search: '?area=1' };
const onLocked = vi.fn();

function start() {
  return startIdleLock({ getLocation: () => location, onLocked });
}
const input = (type = 'pointerdown') => document.dispatchEvent(new Event(type, { bubbles: true }));
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const setVisibility = (v: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('idle auto-lock', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    __resetPinSessionForTests();
    __resetRepoBusyForTests();
    sessionStorage.clear();
    useAuthStore.getState().clear();
    location = { pathname: '/pos/tables', search: '?area=1' };
    onLocked.mockReset();
    installPinSessionPersistence();
    useAuthStore.getState().setSession(null, me());
  });
  afterEach(() => {
    __resetPinSessionForTests();
    __resetRepoBusyForTests();
    useAuthStore.getState().clear();
    setVisibility('visible');
    vi.useRealTimers();
  });

  it('locks after 15 min without input: logout, key cleared, back to the same route', async () => {
    start();
    await tick(PIN_SESSION_IDLE_MS - IDLE_CHECK_INTERVAL_MS);
    expect(onLocked).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).not.toBeNull();
    await tick(IDLE_CHECK_INTERVAL_MS);
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onLocked).toHaveBeenCalledWith({ pathname: '/pos/tables', search: '?area=1' });
    expect(useAuthStore.getState().user).toBeNull();
    expect(sessionStorage.getItem(PIN_SESSION_KEY)).toBeNull();
  });

  it('pointerdown, keydown and wheel reset it; pointer moves and scrolling do not', async () => {
    start();
    await tick(10 * MIN);
    input('pointerdown');
    await tick(10 * MIN);
    input('keydown');
    await tick(10 * MIN);
    input('wheel');
    await tick(10 * MIN);
    expect(onLocked).not.toHaveBeenCalled();
    input('pointermove');
    input('scroll');
    await tick(5 * MIN + IDLE_CHECK_INTERVAL_MS);
    expect(onLocked).toHaveBeenCalledTimes(1);
  });

  it('time hidden counts as idle: locks at once when the page becomes visible', async () => {
    start();
    setVisibility('hidden');
    // the tab is suspended: no timers run, the clock moves on
    vi.setSystemTime(Date.now() + 20 * MIN);
    expect(onLocked).not.toHaveBeenCalled();
    setVisibility('visible');
    await tick(0);
    expect(onLocked).toHaveBeenCalledTimes(1);
  });

  it('never locks /kds, /pin or the back office', async () => {
    start();
    for (const pathname of ['/kds', '/pin', '/admin/reports', '/posx']) {
      location = { pathname, search: '' };
      await tick(PIN_SESSION_IDLE_MS + IDLE_CHECK_INTERVAL_MS);
    }
    expect(onLocked).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).not.toBeNull();
    // back on a POS screen, the idle time already counts
    location = { pathname: '/pos', search: '' };
    await tick(IDLE_CHECK_INTERVAL_MS);
    expect(onLocked).toHaveBeenCalledWith({ pathname: '/pos', search: '' });
  });

  it('a sale/shift write in flight defers the lock until it settles', async () => {
    start();
    const write = deferred();
    const done = trackRepoMutation(() => write.promise);
    expect(isRepoBusy()).toBe(true);
    await tick(PIN_SESSION_IDLE_MS + 5 * IDLE_CHECK_INTERVAL_MS);
    expect(onLocked).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).not.toBeNull();
    write.resolve();
    await done;
    await tick(0);
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('input or a manual Lock during the deferral cancels the idle lock', async () => {
    start();
    const write = deferred();
    void trackRepoMutation(() => write.promise);
    await tick(PIN_SESSION_IDLE_MS + IDLE_CHECK_INTERVAL_MS);
    input();
    write.resolve();
    await tick(0);
    expect(onLocked).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).not.toBeNull();
  });

  it('runs the draft-save hook before logout and uses its return path', async () => {
    const seen: (string | undefined)[] = [];
    registerBeforeIdleLock(async () => {
      seen.push(useAuthStore.getState().user?.id); // still signed in while saving
      return '/pos/order/0190abcd?x=1';
    });
    start();
    await tick(PIN_SESSION_IDLE_MS + IDLE_CHECK_INTERVAL_MS);
    expect(seen).toEqual([ids.cashier]);
    expect(onLocked).toHaveBeenCalledWith({ pathname: '/pos/order/0190abcd', search: '?x=1' });
  });

  it('a failing or hanging hook is skipped and the lock still happens; unregister works', async () => {
    const calls: string[] = [];
    registerBeforeIdleLock(() => {
      calls.push('throws');
      return Promise.reject(new Error('boom'));
    });
    registerBeforeIdleLock(() => {
      calls.push('hangs');
      return new Promise<string>(() => undefined);
    });
    const off = registerBeforeIdleLock(async () => {
      calls.push('removed');
      return '/pos/x';
    });
    registerBeforeIdleLock(async () => {
      calls.push('void');
    });
    registerBeforeIdleLock(async () => 'https://evil.example/'); // not a path: ignored
    off();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    start();
    await tick(PIN_SESSION_IDLE_MS); // the check at exactly 15:00 starts the lock
    expect(calls).toEqual(['throws', 'hangs']);
    expect(onLocked).not.toHaveBeenCalled(); // waiting on the hanging hook
    await tick(4_999);
    expect(onLocked).not.toHaveBeenCalled();
    await tick(1);
    expect(calls).toEqual(['throws', 'hangs', 'void']);
    expect(onLocked).toHaveBeenCalledWith({ pathname: '/pos/tables', search: '?area=1' });
  });

  it('does nothing without a PIN session, and stops after the disposer', async () => {
    const stop = start();
    useAuthStore.getState().setSession('jwt', me({ amr: 'pwd' }));
    await tick(PIN_SESSION_IDLE_MS + IDLE_CHECK_INTERVAL_MS);
    expect(onLocked).not.toHaveBeenCalled();

    useAuthStore.getState().setSession(null, me());
    stop();
    await tick(2 * PIN_SESSION_IDLE_MS);
    expect(onLocked).not.toHaveBeenCalled();
  });

  it('install is idempotent (StrictMode remount): one lock, the newest options win', async () => {
    const first = vi.fn();
    const a = startIdleLock({ getLocation: () => location, onLocked: first });
    a();
    const b = startIdleLock({ getLocation: () => location, onLocked: first });
    const c = start();
    await tick(PIN_SESSION_IDLE_MS + IDLE_CHECK_INTERVAL_MS);
    expect(first).not.toHaveBeenCalled();
    expect(onLocked).toHaveBeenCalledTimes(1);
    b();
    c();
  });
});

describe('repo writes are tracked (whenRepoIdle)', () => {
  beforeEach(async () => {
    __resetRepoBusyForTests();
    await seedSales();
  });

  it('sales and shift mutations count as in flight until they settle, even when they fail', async () => {
    expect(isRepoBusy()).toBe(false);
    const open = salesRepo.openShift({ openingFloat: 10_000, userId: ids.cashier });
    expect(isRepoBusy()).toBe(true);
    let idle = false;
    const waiting = whenRepoIdle().then(() => (idle = true));
    await open;
    await waiting;
    expect(idle).toBe(true);
    expect(isRepoBusy()).toBe(false);

    const cash = shiftRepo.addCashMovement({
      type: 'in',
      amount: 500,
      reason: 'change',
      userId: ids.cashier,
      approvedBy: null,
    });
    expect(isRepoBusy()).toBe(true);
    await cash;
    expect(isRepoBusy()).toBe(false);

    const failing = salesRepo.openShift({ openingFloat: 0, userId: ids.cashier }); // already open
    expect(isRepoBusy()).toBe(true);
    await expect(failing).rejects.toMatchObject({ code: 'SHIFT_ALREADY_OPEN' });
    expect(isRepoBusy()).toBe(false);

    // reads are not tracked
    const read = salesRepo.getOpenShift();
    expect(isRepoBusy()).toBe(false);
    await read;
  });
});
