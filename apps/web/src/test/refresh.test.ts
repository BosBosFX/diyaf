import { refreshSession } from '../lib/api-client';
import { bootstrapSession } from '../lib/session';
import {
  PIN_SESSION_KEY,
  __resetPinSessionForTests,
  type StoredPinSession,
} from '../features/auth/pin-session';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';

const tok = {
  accessToken: 'a1',
  expiresIn: 900,
  user: { id: 'u', amr: 'pwd', role: 'admin' },
};

describe('refreshSession', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.getState().clear();
  });

  it('is single-flight and runs inside the diyaf-refresh web lock', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify(tok))));
    const request = vi.fn((_name: string, cb: () => Promise<unknown>) => cb());
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { locks: { request } });
    const [a, b] = await Promise.all([refreshSession(), refreshSession()]);
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe('diyaf-refresh');
    expect(useAuthStore.getState().accessToken).toBe('a1');
  });

  it('falls back to a plain refresh without navigator.locks', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify(tok))));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', {});
    await refreshSession();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('bootstrapSession (M6 boot order, §15.2 item 5)', () => {
  afterEach(() => {
    __resetPinSessionForTests();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useAuthStore.setState({ accessToken: null, user: null, ready: false });
  });

  it('device load → PIN restore → cookie refresh only when nothing was restored → ready', async () => {
    const order: string[] = [];
    vi.spyOn(useDeviceStore.getState(), 'load').mockImplementation(async () => {
      order.push('device');
      useDeviceStore.setState({ deviceToken: null, info: null, loaded: true });
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        order.push('refresh');
        return Promise.resolve(new Response(JSON.stringify(tok)));
      }),
    );
    vi.stubGlobal('navigator', {});
    // a stored PIN session that cannot restore (no device binding): removed, then the cookie
    const stale: Partial<StoredPinSession> = { v: 1, deviceId: 'd' };
    sessionStorage.setItem(PIN_SESSION_KEY, JSON.stringify(stale));
    await bootstrapSession();
    expect(order).toEqual(['device', 'refresh']);
    expect(sessionStorage.getItem(PIN_SESSION_KEY)).toBeNull();
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'a1', ready: true });
  });
});
