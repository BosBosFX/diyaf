import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import i18n from '../i18n';
import { BranchesPage } from '../features/admin/BranchesPage';
import { BRANCH_SCOPE_STORAGE_KEY, useBranchScopeStore } from '../lib/branch-scope';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { apiError, mockApi, renderAdmin } from './admin-helpers';

const T = (k: string, o?: object): string => String(i18n.t(k, o as never));
const B1 = '0198a000-0000-7000-8000-000000000001';
const B2 = '0198a000-0000-7000-8000-000000000002';

const branch = (id: string, code: string, over: object = {}) => ({
  id,
  code,
  nameAr: `فرع ${code}`,
  nameEn: `Branch ${code}`,
  street: null,
  buildingNo: null,
  district: null,
  city: 'الرياض',
  postalCode: null,
  additionalNo: null,
  phone: null,
  isActive: true,
  version: 1,
  ...over,
});
const device = (id: string, name: string, over: object = {}) => ({
  id,
  branchId: B2,
  code: `P0${id}`,
  name,
  type: 'pos',
  stationId: null,
  lastSeenAt: null,
  revokedAt: null,
  version: 1,
  pendingOps: 0,
  pendingReportedAt: new Date().toISOString(),
  ...over,
});
const ME: Me = {
  id: 'u-owner',
  tenantId: 't1',
  branchId: null,
  role: 'owner',
  nameAr: 'م',
  nameEn: 'O',
  email: null,
  deviceId: null,
  amr: 'pwd',
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
};

const base = (devices: unknown[] | 'fail', patch?: () => { status?: number; json?: unknown }) =>
  [
    (c: { method: string; path: string }) => {
      if (c.method === 'PATCH' && c.path === `/branches/${B2}`)
        return patch?.() ?? { json: branch(B2, 'B02', { isActive: false, version: 2 }) };
      if (c.path.startsWith('/branches'))
        return { json: { items: [branch(B1, 'B01'), branch(B2, 'B02')] } };
      if (c.path === `/devices?branchId=${B2}`)
        return devices === 'fail' ? undefined : { json: { items: devices } };
      return undefined;
    },
  ] as const;

const openDialog = async () => {
  fireEvent.click(
    await screen.findByRole('button', { name: `${T('branches.deactivate')}: فرع B02` }),
  );
  return screen.findByRole('dialog');
};

beforeEach(async () => {
  localStorage.clear();
  useBranchScopeStore.setState({ stored: null });
  useAuthStore.setState({ user: ME, ready: true });
  localStorage.setItem(
    BRANCH_SCOPE_STORAGE_KEY,
    JSON.stringify({ v: 1, userId: ME.id, scope: 'all' }),
  );
  await act(() => i18n.changeLanguage('ar'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('branch deactivation (#160)', () => {
  it('warns that staff and tablets will be blocked and lists tablets that may hold unsynced sales', async () => {
    const stale = new Date(Date.now() - 30 * 60_000).toISOString();
    mockApi([
      ...base([
        device('1', 'Front till', { pendingOps: 3 }),
        device('2', 'Back till'),
        device('3', 'Old tablet', { pendingReportedAt: stale }),
        device('4', 'Revoked', { revokedAt: '2026-01-01T00:00:00Z', pendingOps: 9 }),
      ]),
    ]);
    renderAdmin(<BranchesPage />);
    const dialog = await openDialog();
    expect(within(dialog).getByText(T('branches.deactivateBlocked'))).toBeInTheDocument();
    // 3 live devices (the revoked one is not counted).
    expect(
      await within(dialog).findByText(T('branches.deactivateDevices', { count: 3 })),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        T('branches.deactivateDevicePending', { name: 'Front till', count: 3 }),
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(T('branches.deactivateDeviceUnknown', { name: 'Old tablet' })),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Back till/)).toBeNull();
    expect(within(dialog).queryByText(/Revoked/)).toBeNull();
    expect(within(dialog).getByText(T('branches.deactivateSalesSafe'))).toBeInTheDocument();
  });

  it('devices never block: the PATCH is sent and the branch is deactivated', async () => {
    const calls = mockApi([...base([device('1', 'Front till', { pendingOps: 3 })])]);
    renderAdmin(<BranchesPage />);
    const dialog = await openDialog();
    await within(dialog).findByText(T('branches.deactivateDevices', { count: 1 }));
    fireEvent.click(within(dialog).getByRole('button', { name: T('branches.deactivate') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ version: 1, isActive: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('only open shifts block (409 has_dependants { shifts })', async () => {
    mockApi([
      ...base([], () =>
        apiError(409, 'CONFLICT', { reason: 'has_dependants', dependants: { shifts: 2 } }),
      ),
    ]);
    renderAdmin(<BranchesPage />);
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: T('branches.deactivate') }));
    expect(
      await within(dialog).findByText(T('branches.deactivateShiftsBlocked', { count: 2 })),
    ).toBeInTheDocument();
  });

  it('a failed device lookup does not block the dialog', async () => {
    const calls = mockApi([...base('fail')]);
    renderAdmin(<BranchesPage />);
    const dialog = await openDialog();
    expect(within(dialog).getByText(T('branches.deactivateBlocked'))).toBeInTheDocument();
    expect(within(dialog).queryByTestId('deactivate-devices')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: T('branches.deactivate') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
  });

  it('shows the warning in Arabic', async () => {
    mockApi([...base([device('1', 'Till')])]);
    renderAdmin(<BranchesPage />);
    fireEvent.click(
      await screen.findByRole('button', { name: `${T('branches.deactivate')}: فرع B02` }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/لن يتمكن موظفوه من تسجيل الدخول/)).toBeInTheDocument();
  });

  it('offers "Opening balances" only for active branches', async () => {
    mockApi([
      (c) =>
        c.path.startsWith('/branches')
          ? { json: { items: [branch(B1, 'B01'), branch(B2, 'B02', { isActive: false })] } }
          : undefined,
    ]);
    renderAdmin(<BranchesPage />);
    expect(
      await screen.findByRole('button', { name: `${T('branches.openingBalances')}: فرع B01` }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: `${T('branches.openingBalances')}: فرع B02` }),
    ).toBeNull();
  });
});
