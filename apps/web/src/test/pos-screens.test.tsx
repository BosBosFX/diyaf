import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18n from '../i18n';
import { RequireOpenShift } from '../app/guards';
import { OpenShiftPage } from '../features/pos/OpenShiftPage';
import { SyncPill } from '../features/pos/SyncPill';
import { DevicesPage } from '../features/admin/DevicesPage';
import { useAuthStore } from '../stores/auth-store';
import { resetSyncStatus, useSyncStatus } from '../sync/status';
import { mockApi, renderAdmin } from './admin-helpers';
import { db } from '../db/dexie';
import { ids } from './pos-fixtures';

const sync = vi.hoisted(() => ({ retryFailedOps: vi.fn(), requestPush: vi.fn() }));
vi.mock('../sync/outbox', () => ({ retryFailedOps: sync.retryFailedOps }));
vi.mock('../sync/push', () => ({ requestPush: sync.requestPush }));

const m = vi.hoisted(() => ({
  useOpenShift: vi.fn(),
  salesRepo: { openShift: vi.fn() },
}));
vi.mock('../db/repos', () => ({
  ...m,
  SalesError: class extends Error {
    code = 'X';
  },
}));

const T = (k: string, o: Record<string, unknown> = {}) => i18n.t(k, o) as string;

function renderGate() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={['/pos']}>
        <Routes>
          <Route path="/pos/shift/open" element={<OpenShiftPage />} />
          <Route element={<RequireOpenShift />}>
            <Route path="/pos" element={<div>SELL</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('open-shift gate', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: ids.user, role: 'cashier', amr: 'pin' } as never });
  });

  it('redirects to the open-shift screen when no shift is open', () => {
    m.useOpenShift.mockReturnValue(null);
    renderGate();
    expect(screen.getByRole('heading', { name: T('pos.shift.title') })).toBeInTheDocument();
    expect(screen.queryByText('SELL')).toBeNull();
  });

  it('waits while the shift is loading', () => {
    m.useOpenShift.mockReturnValue(undefined);
    renderGate();
    expect(screen.queryByText('SELL')).toBeNull();
    expect(screen.queryByRole('heading', { name: T('pos.shift.title') })).toBeNull();
  });

  it('lets the cashier sell when a shift is open', () => {
    m.useOpenShift.mockReturnValue({ id: ids.shift });
    renderGate();
    expect(screen.getByText('SELL')).toBeInTheDocument();
  });

  it('opens a shift with the float typed on the numpad, then goes to sell', async () => {
    m.useOpenShift.mockReturnValue(null);
    m.salesRepo.openShift.mockImplementation(() => {
      m.useOpenShift.mockReturnValue({ id: ids.shift });
      return Promise.resolve({ id: ids.shift });
    });
    renderGate();
    for (const k of ['2', '0', '0']) fireEvent.click(screen.getByRole('button', { name: k }));
    expect(screen.getByTestId('float-display').textContent).toContain('200');
    fireEvent.click(screen.getByRole('button', { name: T('pos.shift.open') }));
    await waitFor(() => expect(screen.getByText('SELL')).toBeInTheDocument());
    expect(m.salesRepo.openShift).toHaveBeenCalledWith({ openingFloat: 20000, userId: ids.user });
  });
});

describe('offline badge', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    resetSyncStatus();
  });
  afterEach(() => resetSyncStatus());

  it('reflects useSyncStatus: synced, offline, pending, failed', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SyncPill />
      </I18nextProvider>,
    );
    expect(screen.getByText(T('pos.sync.synced'))).toBeInTheDocument();
    expect(screen.queryByText(T('pos.sync.offline'))).toBeNull();

    act(() => useSyncStatus.setState({ online: false, pending: 3 }));
    expect(screen.getByText(T('pos.sync.offline'))).toBeInTheDocument();
    expect(screen.getByText(T('pos.sync.pending', { count: 3 }))).toBeInTheDocument();
    expect(screen.queryByText(T('pos.sync.synced'))).toBeNull();

    act(() => useSyncStatus.setState({ failed: 2 }));
    expect(screen.getByText(T('pos.sync.failed', { count: 2 }))).toBeInTheDocument();
  });
});

describe('failed sync', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    resetSyncStatus();
    await db.outboxFailed.clear();
    sync.retryFailedOps.mockResolvedValue(1);
  });
  afterEach(async () => {
    resetSyncStatus();
    await db.outboxFailed.clear();
  });

  it('shows the failed count, lists reasons and retries', async () => {
    await db.outboxFailed.put({
      opId: 'op1',
      entity: 'order',
      action: 'settle',
      payload: {},
      clientTs: '2026-11-19T10:00:00.000Z',
      attempts: 5,
      lastError: { code: 'TOTALS_MISMATCH', message: 'm' },
      failedAt: '2026-11-19T10:01:00.000Z',
    });
    await db.outboxFailed.put({
      opId: 'op2',
      entity: 'order',
      action: 'upsert',
      payload: {},
      clientTs: '2026-11-19T10:00:00.000Z',
      attempts: 5,
      lastError: { code: 'WEIRD_CODE', message: 'm' },
      failedAt: '2026-11-19T10:02:00.000Z',
    });
    act(() => useSyncStatus.setState({ failed: 1 }));
    render(
      <I18nextProvider i18n={i18n}>
        <SyncPill />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: T('pos.sync.failed', { count: 1 }) }));
    const dlg = await screen.findByRole('dialog');
    expect(await within(dlg).findByText(T('pos.sync.action.settle'))).toBeInTheDocument();
    // known code: friendly text + raw code; unknown code: generic fallback + raw code
    expect(within(dlg).getByText(T('pos.sync.reasons.TOTALS_MISMATCH'))).toBeInTheDocument();
    expect(within(dlg).getByText('TOTALS_MISMATCH')).toBeInTheDocument();
    expect(within(dlg).getByText(T('pos.sync.reasonUnknown'))).toBeInTheDocument();
    expect(within(dlg).getByText('WEIRD_CODE')).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: T('pos.sync.retry') }));
    await waitFor(() => expect(sync.retryFailedOps).toHaveBeenCalledTimes(1));
    expect(sync.requestPush).toHaveBeenCalled();
  });
});

describe('revoke device with unsynced operations', () => {
  const device = (over = {}) => ({
    id: 'd1',
    branchId: 'b1',
    code: 'P01',
    name: 'Cashier 1',
    type: 'pos',
    stationId: null,
    lastSeenAt: null,
    revokedAt: null,
    version: 1,
    pendingOps: null,
    pendingReportedAt: null,
    ...over,
  });
  const serve = (d: unknown) =>
    mockApi([
      (c) =>
        c.method === 'GET'
          ? { json: { items: c.path.startsWith('/devices') ? [d] : [] } }
          : undefined,
    ]);

  beforeEach(async () => {
    await act(() => i18n.changeLanguage('en'));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await act(() => i18n.changeLanguage('ar'));
  });

  it('warns with the count and time when pendingOps > 0', async () => {
    serve(device({ pendingOps: 4, pendingReportedAt: '2026-11-19T10:00:00.000Z' }));
    renderAdmin(<DevicesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Revoke: Cashier 1/ }));
    const warn = await screen.findByTestId('pending-warning');
    expect(warn.textContent).toContain('4 unsynced operation');
    expect(screen.getByRole('button', { name: 'Revoke anyway' })).toBeInTheDocument();
  });

  it('shows no warning when nothing is pending', async () => {
    serve(device({ pendingOps: 0, pendingReportedAt: new Date().toISOString() }));
    renderAdmin(<DevicesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Revoke: Cashier 1/ }));
    await screen.findByText(/will stop working/);
    expect(screen.queryByTestId('pending-warning')).toBeNull();
  });

  it('warns when the device never reported its sync state', async () => {
    serve(device({ pendingOps: null, pendingReportedAt: null }));
    renderAdmin(<DevicesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Revoke: Cashier 1/ }));
    expect((await screen.findByTestId('pending-warning')).textContent).toContain(
      'never reported its sync state',
    );
  });

  it('warns with the age when the last report is older than 10 minutes', async () => {
    serve(
      device({
        pendingOps: 0,
        pendingReportedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
      }),
    );
    renderAdmin(<DevicesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Revoke: Cashier 1/ }));
    const text = (await screen.findByTestId('pending-warning')).textContent ?? '';
    expect(text).toMatch(/25 minutes ago/);
    expect(text).not.toContain('unsynced operation');
  });
});
