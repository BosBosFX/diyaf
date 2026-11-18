import { refreshSession } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';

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
