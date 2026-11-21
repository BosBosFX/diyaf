import bcrypt from 'bcryptjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18n from '../i18n';
import { applyPull } from '../sync/pull';
import { PinLogin } from '../features/auth/PinLogin';
import {
  PIN_SESSION_KEY,
  __resetPinSessionForTests,
  installPinSessionPersistence,
  type StoredPinSession,
} from '../features/auth/pin-session';
import { pinLogin } from '../features/auth/pin-auth';
import { db } from '../db/dexie';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { useSyncStatus } from '../sync/status';
import { TOKEN, fullPull, ids, json, resetAll } from './sync-fixtures';

const PIN = '1234';
const hash = bcrypt.hashSync(PIN, 4); // low cost keeps tests fast; compare reads the cost from the hash

const offline = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );

async function seedStaff() {
  await applyPull(fullPull({ pinHash: hash }), { token: TOKEN, sentCursor: null });
}

describe('pinLogin (offline, from Dexie)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetAll();
    await seedStaff();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('logs in with the correct PIN while fetch fails', async () => {
    offline();
    const me = await pinLogin(ids.cashier, PIN);
    expect(me).toMatchObject({
      id: ids.cashier,
      amr: 'pin',
      role: 'cashier',
      tenantId: ids.tenant,
      deviceId: ids.device,
    });
    const s = useAuthStore.getState();
    expect(s.user?.id).toBe(ids.cashier);
    expect(s.accessToken).toBeNull();
    // background upgrade fails quietly and keeps the offline session
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(useAuthStore.getState().user?.id).toBe(ids.cashier);
  });

  it('rejects a wrong PIN, an inactive user and a user without a PIN as INVALID_CREDENTIALS', async () => {
    offline();
    await expect(pinLogin(ids.cashier, '9999')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await db.users.update(ids.cashier, { isActive: false });
    await expect(pinLogin(ids.cashier, PIN)).rejects.toBeInstanceOf(ApiError);
    await db.users.update(ids.cashier, { isActive: true, pinHash: null });
    await expect(pinLogin(ids.cashier, PIN)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('online: upgrades to a server PIN JWT in the background', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(
        json({
          accessToken: 'jwt_pin',
          expiresIn: 43200,
          user: { ...fullPull().entities.users[0], amr: 'pin', id: ids.cashier },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    await pinLogin(ids.cashier, PIN, { online: true });
    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('jwt_pin'));
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/auth/pin-login');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('M6 X1: persists identity only (no token); the background JWT upgrade keeps the clock', async () => {
    __resetPinSessionForTests();
    sessionStorage.clear();
    const dispose = installPinSessionPersistence();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(
            json({
              accessToken: 'jwt_pin_secret',
              expiresIn: 43200,
              user: { ...fullPull().entities.users[0], amr: 'pin', id: ids.cashier },
            }),
          ),
        ),
      );
      await pinLogin(ids.cashier, PIN, { online: true });
      const first = JSON.parse(sessionStorage.getItem(PIN_SESSION_KEY)!) as StoredPinSession;
      expect(Object.keys(first).sort()).toEqual(
        ['deviceId', 'lastInputAt', 'lastSeenAt', 'startedAt', 'user', 'v'].sort(),
      );
      expect(first).toMatchObject({ v: 1, deviceId: ids.device, user: { id: ids.cashier } });
      await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('jwt_pin_secret'));
      const raw = sessionStorage.getItem(PIN_SESSION_KEY)!;
      expect(raw).not.toContain('jwt_pin_secret');
      expect((JSON.parse(raw) as StoredPinSession).startedAt).toBe(first.startedAt);
    } finally {
      dispose();
      __resetPinSessionForTests();
      sessionStorage.clear();
    }
  });

  it('online: DEVICE_REVOKED from the background call ends the session and forgets the device', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ error: { code: 'DEVICE_REVOKED', message: 'x' } }, 401))),
    );
    await pinLogin(ids.cashier, PIN, { online: true });
    await waitFor(() => expect(useDeviceStore.getState().deviceToken).toBeNull());
    expect(useAuthStore.getState().user).toBeNull();
    expect(await db.users.count()).toBe(0); // PIN hashes leave the device
  });
});

function renderPin() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={['/pin']}>
        <Routes>
          <Route path="/pin" element={<PinLogin />} />
          <Route path="/pos" element={<p>POS SCREEN</p>} />
          <Route path="/device-setup" element={<p>REGISTER SCREEN</p>} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

async function enter(pin: string) {
  for (const d of pin) fireEvent.click(screen.getByRole('button', { name: d }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pin.ok') }));
  });
}

describe('PinLogin screen (offline)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetAll();
    offline();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows staff from Dexie and signs in with no network', async () => {
    await seedStaff();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderPin();
    fireEvent.click(await screen.findByRole('button', { name: /سارة/ }));
    await enter(PIN);
    expect(await screen.findByText('POS SCREEN')).toBeInTheDocument();
    expect(useAuthStore.getState().user?.amr).toBe('pin');
  });

  it('counts wrong PINs and locks after 5 failures', async () => {
    await seedStaff();
    renderPin();
    fireEvent.click(await screen.findByRole('button', { name: /سارة/ }));
    for (let i = 0; i < 4; i++) {
      await enter('9999');
      await waitFor(() =>
        expect(screen.getByText(i18n.t('pin.attemptsLeft', { count: 4 - i }))).toBeInTheDocument(),
      );
    }
    await enter('9999');
    expect(await screen.findByText(i18n.t('pin.locked', { seconds: 30 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();
    // the correct PIN cannot be tried while locked
    expect(screen.getByRole('button', { name: i18n.t('pin.ok') })).toBeDisabled();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('first run with no staff: pulls, and shows the offline hint when that fails', async () => {
    renderPin();
    // the screen kicked off a pull (fetch fails: offline)
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toBe('/api/v1/sync/pull');
    await waitFor(() => expect(useSyncStatus.getState().error?.code).toBe('NETWORK'));
    expect(await screen.findByText(i18n.t('sync.offlineNoData'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('common.retry') })).toBeInTheDocument();
  });

  it('first run online: tiles appear once the pull lands', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json(fullPull({ pinHash: hash })))),
    );
    renderPin();
    expect(await screen.findByRole('button', { name: /سارة/ })).toBeInTheDocument();
  });

  it('routes to device registration when the device is not registered', async () => {
    useDeviceStore.setState({ deviceToken: null, info: null });
    renderPin();
    expect(await screen.findByText('REGISTER SCREEN')).toBeInTheDocument();
  });
});
