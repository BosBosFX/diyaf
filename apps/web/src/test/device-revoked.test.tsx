import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { RouterProvider, createMemoryRouter } from 'react-router';
import i18n from '../i18n';
import { db, type OutboxRow } from '../db/dexie';
import { DeviceRevoked } from '../features/auth/DeviceRevoked';
import { pushOnce } from '../sync/push';
import {
  DEVICE_REVOKED_PATH,
  isRevokedWithUnsyncedOps,
  setDeviceRevokedHandler,
  shouldRedirectToRevoked,
} from '../sync/revoked';
import { useDeviceStore } from '../stores/device-store';
import { json, resetAll } from './sync-fixtures';

const op = (n: number, action: string): OutboxRow => ({
  opId: `01900000-0000-7000-8000-0000000000f${n}`,
  entity: action === 'open' ? 'shift' : 'order',
  action,
  payload: {},
  clientTs: '2026-11-19T10:00:00.000Z',
  attempts: 0,
  lastError: null,
});

function renderApp(initial: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>HOME</p> },
      { path: DEVICE_REVOKED_PATH, element: <DeviceRevoked /> },
      { path: '/device-setup', element: <p>ADMIN LOGIN + SETUP</p> },
      { path: '/pos', element: <p>POS</p> },
    ],
    { initialEntries: [initial] },
  );
  render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
  return router;
}

describe('revoked device screen (no session)', () => {
  beforeEach(async () => {
    await resetAll();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setDeviceRevokedHandler(() => undefined);
  });

  it('DEVICE_REVOKED during push routes a cashier straight to the stuck-sales screen', async () => {
    await db.outbox.bulkPut([op(1, 'open'), op(2, 'upsert'), op(3, 'settle')]);
    const router = renderApp('/pos');
    setDeviceRevokedHandler(() => void router.navigate(DEVICE_REVOKED_PATH, { replace: true }));
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json({ error: { code: 'DEVICE_REVOKED', message: 'x' } }, 401))),
    );
    await act(async () => {
      expect(await pushOnce()).toEqual({ status: 'revoked' });
    });

    expect(router.state.location.pathname).toBe(DEVICE_REVOKED_PATH);
    expect(await screen.findByText(i18n.t('sync.stuckSales', { count: 1 }))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('sync.stuckOps', { count: 3 }))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('sync.rebindBlocked'))).toBeInTheDocument();
    expect(await db.outbox.count()).toBe(3); // nothing wiped

    // the admin path: re-registration goes through the admin login
    fireEvent.click(screen.getByRole('link', { name: i18n.t('sync.registerAgain') }));
    expect(await screen.findByText('ADMIN LOGIN + SETUP')).toBeInTheDocument();
  });

  it('with nothing unsynced it just says the tablet was deactivated', async () => {
    await useDeviceStore.getState().forget();
    renderApp(DEVICE_REVOKED_PATH);
    expect(await screen.findByText(i18n.t('sync.revokedBody'))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('sync.rebindBlocked'))).toBeNull();
    expect(screen.getByRole('link', { name: i18n.t('sync.registerAgain') })).toBeInTheDocument();
  });

  it('a bound device never sees it', async () => {
    renderApp(DEVICE_REVOKED_PATH);
    expect(await screen.findByText('HOME')).toBeInTheDocument();
  });

  it('boot check: after a reload, a revoked device with unsynced ops goes back to the screen', async () => {
    expect(await isRevokedWithUnsyncedOps()).toBe(false); // bound
    await useDeviceStore.getState().forget();
    expect(await isRevokedWithUnsyncedOps()).toBe(false); // nothing unsynced
    await db.outboxFailed.put({ ...op(4, 'refund'), failedAt: 'x' });
    expect(await isRevokedWithUnsyncedOps()).toBe(true);
    expect(shouldRedirectToRevoked('/login')).toBe(true);
    expect(shouldRedirectToRevoked('/pin')).toBe(true);
    expect(shouldRedirectToRevoked('/device-setup')).toBe(false);
    expect(shouldRedirectToRevoked('/admin/devices')).toBe(false);
    expect(shouldRedirectToRevoked(DEVICE_REVOKED_PATH)).toBe(false);
  });
});
