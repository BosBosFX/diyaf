import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import i18n from '../i18n';
import { ResetDeviceCard } from '../features/auth/ResetDeviceCard';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { resetSyncStatus, useSyncStatus } from '../sync/status';
import { useToastStore } from '../stores/toast-store';

// Coded against the §14.6 signatures; the offline-sync modules are mocked here.
const m = vi.hoisted(() => {
  class UnsyncedDataError extends Error {
    code = 'UNSYNCED_DATA';
  }
  class DeviceResetBlockedError extends Error {
    code = 'OPEN_SHIFT';
  }
  return {
    UnsyncedDataError,
    DeviceResetBlockedError,
    reset: vi.fn(),
    login: vi.fn(),
    revoke: vi.fn(),
    counts: { ops: 0, sales: 0 } as { ops: number; sales: number },
    shift: null as unknown,
  };
});
vi.mock('../db/dexie', () => ({
  UnsyncedDataError: m.UnsyncedDataError,
  DeviceResetBlockedError: m.DeviceResetBlockedError,
}));
vi.mock('../db/repos', () => ({ useOpenShift: () => m.shift }));
vi.mock('../db/repos/sales-hooks', () => ({ useUnsyncedCounts: () => m.counts }));
vi.mock('../sync/device-reset', () => ({ resetThisDevice: m.reset }));
vi.mock('../features/admin/data', () => ({
  useRevokeDevice: () => ({ mutateAsync: m.revoke }),
}));
vi.mock('../lib/session', () => ({ applyToken: vi.fn() }));
vi.mock('../lib/api-client', async (orig) => {
  const real = await orig<Record<string, unknown> & { api: Record<string, unknown> }>();
  return { ...real, api: { ...real.api, login: m.login } };
});

import { ApiError } from '../lib/api-client';

const T = (k: string, o: Record<string, unknown> = {}) => i18n.t(k, o);
const info = { id: 'dev-1', code: 'P03', name: 'Cashier', type: 'pos' } as const;

function view() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <ResetDeviceCard />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

async function openAndSubmit(password = 'secret-pass') {
  fireEvent.click(screen.getByRole('button', { name: T('device.reset.button') }));
  fireEvent.change(await screen.findByLabelText(T('device.reset.password')), {
    target: { value: password },
  });
  fireEvent.click(screen.getByRole('button', { name: T('device.reset.confirm') }));
}

describe('Reset this device (§14.6)', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    vi.clearAllMocks();
    m.counts = { ops: 0, sales: 0 };
    m.shift = null;
    m.login.mockResolvedValue({ accessToken: 't', user: { id: 'u' } });
    m.reset.mockResolvedValue({ device: { id: info.id } });
    m.revoke.mockResolvedValue({});
    useToastStore.setState({ items: [] });
    resetSyncStatus();
    useDeviceStore.setState({ info: { ...info } as never });
    useAuthStore.setState({
      user: { id: 'u', email: 'owner@x.sa', role: 'owner', amr: 'pwd' } as never,
    });
  });

  it('shows the binding and is enabled when nothing blocks', () => {
    view();
    expect(screen.getByText(/P03 · Cashier/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: T('device.reset.button') })).toBeEnabled();
    expect(screen.getByRole('link', { name: T('device.toPin') })).toHaveAttribute('href', '/pin');
  });

  it('is blocked with the reason while operations are unsynced', () => {
    m.counts = { ops: 4, sales: 2 };
    view();
    expect(screen.getByRole('button', { name: T('device.reset.button') })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      T('device.reset.blockedUnsynced', { count: 4 }),
    );
  });

  it('is blocked while a shift is open', () => {
    m.shift = { id: 's1' };
    view();
    expect(screen.getByRole('button', { name: T('device.reset.button') })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(T('device.reset.blockedShift'));
  });

  it('offline or server unreachable: online-only message, nothing is wiped', async () => {
    useSyncStatus.setState({ online: false, reachable: false, offlineReason: 'server' } as never);
    view();
    await openAndSubmit();
    expect(await screen.findByText(T('device.reset.problem.offline'))).toBeInTheDocument();
    expect(m.login).not.toHaveBeenCalled();
    expect(m.reset).not.toHaveBeenCalled();
  });

  it('wrong password: nothing is wiped', async () => {
    m.login.mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'bad'));
    view();
    await openAndSubmit('nope-nope');
    expect(await screen.findByText(T('device.reset.problem.wrongPassword'))).toBeInTheDocument();
    expect(m.login).toHaveBeenCalledWith('owner@x.sa', 'nope-nope');
    expect(m.reset).not.toHaveBeenCalled();
  });

  it('the repo guard wins a race: unsynced / open shift are reported, nothing revoked', async () => {
    m.reset.mockRejectedValue(new m.DeviceResetBlockedError('s1'));
    view();
    await openAndSubmit();
    expect(await screen.findByText(T('device.reset.problem.openShift'))).toBeInTheDocument();
    expect(m.revoke).not.toHaveBeenCalled();
  });

  it('success: wipes, then revokes on the server, then a success toast', async () => {
    view();
    await openAndSubmit();
    await waitFor(() => expect(m.revoke).toHaveBeenCalledWith('dev-1'));
    expect(m.reset).toHaveBeenCalledTimes(1);
    expect(m.reset.mock.invocationCallOrder[0]).toBeLessThan(m.revoke.mock.invocationCallOrder[0]!);
    await waitFor(() =>
      expect(useToastStore.getState().items.map((i) => (i.message as { key: string }).key)).toEqual(
        ['device.reset.done'],
      ),
    );
  });

  it('a failed revoke keeps the reset and tells the admin to revoke the code', async () => {
    m.revoke.mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    view();
    await openAndSubmit();
    await waitFor(() => expect(useToastStore.getState().items).toHaveLength(1));
    const item = useToastStore.getState().items[0]!;
    expect(item).toMatchObject({
      kind: 'error',
      message: { key: 'device.reset.revokeFailed', params: { code: 'P03' } },
    });
  });

  it('a 404 on revoke (already gone) counts as success; English renders too', async () => {
    await act(() => i18n.changeLanguage('en'));
    m.revoke.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x'));
    view();
    expect(screen.getByRole('button', { name: 'Reset this device' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset this device' }));
    fireEvent.change(await screen.findByLabelText('Admin password'), {
      target: { value: 'abcdefgh' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(useToastStore.getState().items[0]?.kind).toBe('success'));
  });
});
