import bcrypt from 'bcryptjs';
import type { Me } from '@diyaf/shared';
import { db } from '../db/dexie';
import {
  PIN_SESSION_IDLE_MS,
  PIN_SESSION_KEY,
  PIN_SESSION_MAX_AGE_MS,
  __resetPinSessionForTests,
  installPinSessionPersistence,
  restorePinSession,
  type StoredPinSession,
} from '../features/auth/pin-session';
import { pinLogin } from '../features/auth/pin-auth';
import { __closeAuthBroadcastForTests, initAuthBroadcast, refreshSession } from '../lib/api-client';
import { bootstrapSession, logout } from '../lib/session';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { resetThisDevice } from '../sync/device-reset';
import { applyPull } from '../sync/pull';
import { handleDeviceRevoked, setDeviceRevokedHandler } from '../sync/revoked';
import { fullPull, ids, json, resetAll, TOKEN } from './sync-fixtures';

/*
 * M6 X1 (ARCHITECTURE §15.2, #132): the PIN session survives a reload in the same tab, checked
 * against Dexie, within 15 min idle and 12 h absolute; every exit path clears it.
 */

const PIN = '1234';
const hash = bcrypt.hashSync(PIN, 4);
const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const cashierMe = (over: Partial<Me> = {}): Me => ({
  id: ids.cashier,
  tenantId: ids.tenant,
  branchId: ids.branch,
  role: 'cashier',
  nameAr: 'سارة',
  nameEn: 'Sara',
  email: null,
  deviceId: ids.device,
  amr: 'pin',
  tenant: { id: ids.tenant, nameAr: 'مطعم ضياف', nameEn: 'Diyaf Restaurant' },
  ...over,
});

function stored(
  over: Partial<StoredPinSession> = {},
  user: Partial<Me> = {},
): StoredPinSession & Record<string, unknown> {
  return {
    v: 1,
    user: cashierMe(user),
    deviceId: ids.device,
    startedAt: ago(60 * MIN),
    lastSeenAt: ago(MIN),
    lastInputAt: ago(2 * MIN),
    ...over,
  };
}

const putStored = (v: unknown) =>
  sessionStorage.setItem(PIN_SESSION_KEY, typeof v === 'string' ? v : JSON.stringify(v));
const readKey = (): StoredPinSession | null => {
  const raw = sessionStorage.getItem(PIN_SESSION_KEY);
  return raw ? (JSON.parse(raw) as StoredPinSession) : null;
};
const at = (path: string) => window.history.replaceState(null, '', path);

/** /auth/refresh answers with an ADMIN session (the cookie exists in this browser). */
const adminCookie = () =>
  vi.fn((url: string) =>
    Promise.resolve(
      url.endsWith('/auth/refresh')
        ? json({
            accessToken: 'jwt_admin',
            expiresIn: 900,
            user: { ...cashierMe(), id: 'admin', role: 'admin', amr: 'pwd' },
          })
        : json({ error: { code: 'UNAUTHENTICATED', message: 'x' } }, 401),
    ),
  );

/** A page reload: in-memory state (stores, listeners) is lost; sessionStorage and Dexie stay. */
async function reload(): Promise<void> {
  __resetPinSessionForTests();
  useAuthStore.setState({ accessToken: null, user: null, ready: false });
  useDeviceStore.setState({ deviceToken: null, info: null, loaded: false });
  await bootstrapSession();
}

async function signIn(): Promise<Me> {
  installPinSessionPersistence();
  return pinLogin(ids.cashier, PIN, { online: false });
}

beforeEach(async () => {
  __resetPinSessionForTests();
  sessionStorage.clear();
  await resetAll();
  await applyPull(fullPull({ pinHash: hash }), { token: TOKEN, sentCursor: null });
  setDeviceRevokedHandler(() => undefined);
  at('/pos');
  vi.stubGlobal('fetch', adminCookie());
});
afterEach(() => {
  __resetPinSessionForTests();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  at('/');
});

describe('restore on reload', () => {
  it('restores within 15 min on /pos: no token, no refresh cookie, the stored clock is kept', async () => {
    const s = stored({ lastInputAt: ago(14 * MIN) });
    putStored(s);
    await reload();
    const a = useAuthStore.getState();
    expect(a.user).toMatchObject({ id: ids.cashier, amr: 'pin', role: 'cashier' });
    expect(a.accessToken).toBeNull();
    expect(a.ready).toBe(true);
    // the PIN session wins: the admin cookie is never used in this tab
    expect(fetch).not.toHaveBeenCalled();
    // a reload never extends the idle window or the 12 h cap
    expect(readKey()).toMatchObject({ startedAt: s.startedAt, lastInputAt: s.lastInputAt });
  });

  it('after 15 min without input on /pos: no restore, the key is removed, the cookie refresh runs', async () => {
    putStored(stored({ lastInputAt: ago(PIN_SESSION_IDLE_MS + 1_000), lastSeenAt: ago(0) }));
    await reload();
    expect(readKey()).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0]))).toEqual(['/api/v1/auth/refresh']);
    // no PIN session; the cookie gave this browser its admin session as before M6
    expect(useAuthStore.getState().user).toMatchObject({ amr: 'pwd' });
  });

  it('/kds measures lastSeenAt (passive board), /pos measures lastInputAt', async () => {
    const kds = stored({ lastInputAt: ago(3 * 60 * MIN), lastSeenAt: ago(MIN) });
    at('/kds');
    putStored(kds);
    expect(await restorePinSession()).toMatchObject({ id: ids.cashier });

    __resetPinSessionForTests();
    useAuthStore.getState().clear();
    at('/pos/orders');
    putStored(kds);
    expect(await restorePinSession()).toBeNull();
    expect(readKey()).toBeNull();

    at('/kds');
    putStored(stored({ lastInputAt: ago(MIN), lastSeenAt: ago(16 * MIN) }));
    expect(await restorePinSession()).toBeNull();
  });

  it('caps the session at 12 h from startedAt, whatever the activity', async () => {
    putStored(stored({ startedAt: ago(PIN_SESSION_MAX_AGE_MS + MIN), lastInputAt: ago(0) }));
    expect(await restorePinSession()).toBeNull();
    expect(readKey()).toBeNull();

    putStored(stored({ startedAt: ago(PIN_SESSION_MAX_AGE_MS - MIN), lastInputAt: ago(0) }));
    expect(await restorePinSession()).toMatchObject({ id: ids.cashier });
  });

  it('rejects a time more than 60 s in the future (clock moved back)', async () => {
    const future = new Date(Date.now() + 2 * MIN).toISOString();
    putStored(stored({ lastInputAt: future }));
    expect(await restorePinSession()).toBeNull();
    putStored(stored({ startedAt: future }));
    expect(await restorePinSession()).toBeNull();
    // a small skew is tolerated
    putStored(stored({ lastInputAt: new Date(Date.now() + 30_000).toISOString() }));
    expect(await restorePinSession()).not.toBeNull();
  });

  const rejections: [string, () => Promise<void> | void][] = [
    ['malformed JSON', () => putStored('{oops')],
    ['another version', () => putStored({ ...stored(), v: 2 })],
    ['a password identity', () => putStored(stored({}, { amr: 'pwd' }))],
    ['missing timestamps', () => putStored({ ...stored(), lastInputAt: 'never' })],
    [
      'another device in storage',
      () => putStored(stored({ deviceId: '01900000-0000-7000-8000-0000000000ff' })),
    ],
    [
      'a user bound to another device',
      () => putStored(stored({}, { deviceId: '01900000-0000-7000-8000-0000000000ff' })),
    ],
    [
      'no device binding (revoked, then reloaded)',
      async () => {
        putStored(stored());
        await useDeviceStore.getState().forget();
      },
    ],
    [
      'a user who left Dexie',
      async () => {
        putStored(stored());
        await db.users.delete(ids.cashier);
      },
    ],
    [
      'a deactivated user',
      async () => {
        putStored(stored());
        await db.users.update(ids.cashier, { isActive: false });
      },
    ],
    [
      'a user whose PIN was removed',
      async () => {
        putStored(stored());
        await db.users.update(ids.cashier, { pinHash: null });
      },
    ],
    [
      'a changed role',
      async () => {
        putStored(stored());
        await db.users.update(ids.cashier, { role: 'manager' });
      },
    ],
    [
      'a user moved to another branch',
      async () => {
        putStored(stored());
        await db.users.update(ids.cashier, { branchId: '01900000-0000-7000-8000-0000000000bb' });
      },
    ],
  ];
  it.each(rejections)('rejects %s and removes the key', async (_name, arrange) => {
    await arrange();
    await reload();
    expect(useAuthStore.getState().user?.amr).not.toBe('pin');
    expect(readKey()).toBeNull();
  });

  it('takes names and role fresh from Dexie; a tenant-wide user (branch null) is allowed', async () => {
    await db.users.update(ids.cashier, { nameAr: 'سارة م', nameEn: 'Sara M', branchId: null });
    putStored(stored({}, { nameAr: 'قديم', nameEn: 'Old' }));
    const me = await restorePinSession();
    expect(me).toMatchObject({ nameAr: 'سارة م', nameEn: 'Sara M', role: 'cashier' });
    expect(readKey()!.user.nameEn).toBe('Sara M');
  });

  it('works offline: sessionStorage + Dexie only, no request at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    putStored(stored());
    await reload();
    expect(useAuthStore.getState().user).toMatchObject({ id: ids.cashier, amr: 'pin' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('no stored session: the device loads first, then the cookie refresh (boot order)', async () => {
    await reload();
    expect(useDeviceStore.getState()).toMatchObject({ deviceToken: TOKEN, loaded: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'jwt_admin', ready: true });
    // a password session never writes the key
    expect(readKey()).toBeNull();
  });
});

describe('clearing', () => {
  it('Lock (logout) removes the key', async () => {
    await signIn();
    expect(readKey()).not.toBeNull();
    await logout();
    expect(readKey()).toBeNull();
    await reload();
    expect(useAuthStore.getState().user?.amr).not.toBe('pin');
  });

  it('device auth lost (#118) removes the key', async () => {
    await signIn();
    await handleDeviceRevoked();
    expect(useAuthStore.getState().user).toBeNull();
    expect(readKey()).toBeNull();
  });

  it('reset this device (#119) removes the key', async () => {
    await signIn();
    await resetThisDevice();
    expect(readKey()).toBeNull();
  });

  it('a password login in the same tab removes the key', async () => {
    await signIn();
    useAuthStore.getState().setSession('jwt_admin', cashierMe({ id: 'admin', amr: 'pwd' }));
    expect(readKey()).toBeNull();
  });

  it('switching user restarts the 12 h clock; the same user re-applied keeps it', async () => {
    await signIn();
    const first = readKey()!;
    putStored({ ...first, startedAt: ago(5 * 60 * MIN) });
    // the persistence keeps its in-memory clock; re-applying the same user keeps startedAt
    useAuthStore.getState().setSession('jwt_pin', cashierMe());
    expect(readKey()!.startedAt).toBe(first.startedAt);

    const other = cashierMe({ id: '01900000-0000-7000-8000-0000000000aa', nameEn: 'Omar' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10 * MIN);
    useAuthStore.getState().setSession(null, other);
    vi.useRealTimers();
    const next = readKey()!;
    expect(next.user.id).toBe(other.id);
    expect(Date.parse(next.startedAt)).toBeGreaterThan(Date.parse(first.startedAt));
  });
});

/** A per-tab sessionStorage (jsdom has one per window; tabs are separate windows). */
class TabStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  copy(): TabStorage {
    const t = new TabStorage();
    for (const [k, v] of this.m) t.setItem(k, v);
    return t;
  }
}

describe('cross-tab', () => {
  /** "Another tab": a second channel on the same name (a channel never hears its own posts). */
  function otherTab() {
    const ch = new BroadcastChannel('diyaf-auth');
    const heard: unknown[] = [];
    ch.onmessage = (ev: MessageEvent) => heard.push(ev.data);
    return { ch, heard };
  }
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const adminMe = () => cashierMe({ id: 'admin', role: 'admin', amr: 'pwd', email: 'a@x.sa' });

  afterEach(() => __closeAuthBroadcastForTests());

  it('a PIN tab ignores an admin refresh in another tab: stays the cashier, key intact', async () => {
    initAuthBroadcast();
    await signIn();
    const key = sessionStorage.getItem(PIN_SESSION_KEY);
    const tab = otherTab();
    tab.ch.postMessage({ accessToken: 'jwt_admin', user: adminMe() });
    await settle();
    tab.ch.close();
    expect(useAuthStore.getState().user).toMatchObject({ id: ids.cashier, amr: 'pin' });
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(sessionStorage.getItem(PIN_SESSION_KEY)).toBe(key);
  });

  it('a locked or logged-out tab ignores an admin refresh elsewhere: stays locked, no token', async () => {
    initAuthBroadcast();
    await signIn();
    await logout(); // Lock (the idle lock runs the same path)
    const tab = otherTab();
    tab.ch.postMessage({ accessToken: 'jwt_admin', user: adminMe() });
    await settle();
    tab.ch.close();
    expect(useAuthStore.getState()).toMatchObject({ user: null, accessToken: null });
    expect(sessionStorage.getItem(PIN_SESSION_KEY)).toBeNull();
  });

  it('an admin tab still takes another tab’s refreshed admin token (unchanged)', async () => {
    initAuthBroadcast();
    useAuthStore.getState().setSession('jwt_old', adminMe());
    const tab = otherTab();
    tab.ch.postMessage({ accessToken: 'jwt_new', user: adminMe() });
    await settle();
    tab.ch.close();
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'jwt_new', user: { amr: 'pwd' } });
  });

  it('a PIN login, its JWT upgrade and its Lock broadcast nothing, so an admin tab stays admin', async () => {
    initAuthBroadcast();
    const tab = otherTab();
    // positive control: an admin refresh here IS heard by the other tab
    vi.stubGlobal('navigator', {});
    await refreshSession();
    await settle();
    expect(tab.heard).toHaveLength(1);
    useAuthStore.getState().clear();

    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          json({ accessToken: 'jwt_pin', expiresIn: 43200, user: { ...cashierMe(), amr: 'pin' } }),
        ),
      ),
    );
    installPinSessionPersistence();
    await pinLogin(ids.cashier, PIN, { online: true });
    await vi.waitFor(() => expect(useAuthStore.getState().accessToken).toBe('jwt_pin'));
    await logout();
    await settle();
    tab.ch.close();
    expect(tab.heard).toHaveLength(1); // nothing from the PIN session
  });

  it('each tab has its own session; Lock in one tab leaves a duplicated tab signed in', async () => {
    const tabA = new TabStorage();
    vi.stubGlobal('sessionStorage', tabA);
    await signIn();
    expect(tabA.getItem(PIN_SESSION_KEY)).not.toBeNull();

    // A new tab starts empty: it never inherits the cashier's session.
    const tabB = new TabStorage();
    vi.stubGlobal('sessionStorage', tabB);
    await reload();
    expect(useAuthStore.getState().user?.amr).not.toBe('pin');
    expect(tabB.getItem(PIN_SESSION_KEY)).toBeNull();

    // Chrome "duplicate tab" copies sessionStorage (accepted, #132): it restores.
    const tabC = tabA.copy();
    vi.stubGlobal('sessionStorage', tabC);
    await reload();
    expect(useAuthStore.getState().user).toMatchObject({ id: ids.cashier, amr: 'pin' });

    // Lock in tab A: only tab A's key goes.
    vi.stubGlobal('sessionStorage', tabA);
    await logout();
    expect(tabA.getItem(PIN_SESSION_KEY)).toBeNull();
    expect(tabC.getItem(PIN_SESSION_KEY)).not.toBeNull();
    vi.stubGlobal('sessionStorage', tabC);
    await reload();
    expect(useAuthStore.getState().user).toMatchObject({ id: ids.cashier, amr: 'pin' });
  });
});
