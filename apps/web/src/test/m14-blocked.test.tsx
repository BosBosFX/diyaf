import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { RouterProvider, createMemoryRouter, useLocation } from 'react-router';
import { useState } from 'react';
import i18n from '../i18n';
import { AccessBlockedGate } from '../app/access-gate/AccessBlockedGate';
import { RequireAdminAuth } from '../app/guards';
import { AccountBlocked } from '../features/auth/AccountBlocked';
import { AdminLogin } from '../features/auth/AdminLogin';
import { request } from '../lib/api-client';
import { queryClient } from '../lib/query-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { useSyncStatus } from '../sync/status';
import type { Me } from '../lib/types';
import { apiError, mockApi } from './admin-helpers';

const access = vi.hoisted(() => ({
  markAccessBlocked: vi.fn(),
  probeAccessNow: vi.fn(),
  restoreAccessBlocked: vi.fn(),
}));
vi.mock('../sync/access-blocked', () => access);

const T = (k: string, o?: object): string => String(i18n.t(k, o as never));

const me = (amr: Me['amr'], role: Me['role'] = 'owner'): Me => ({
  id: 'u1',
  tenantId: 't1',
  branchId: null,
  role,
  nameAr: 'م',
  nameEn: 'U',
  email: null,
  deviceId: null,
  amr,
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
});

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderApp(router: ReturnType<typeof createMemoryRouter>) {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  access.restoreAccessBlocked.mockResolvedValue(undefined);
  access.probeAccessNow.mockResolvedValue(false);
  queryClient.clear();
  useDeviceStore.setState({ loaded: true, deviceToken: null });
  useSyncStatus.setState({ blocked: null });
  await act(() => i18n.changeLanguage('en'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, ready: false });
  useDeviceStore.setState({ deviceToken: null });
  useSyncStatus.setState({ blocked: null });
});

describe('/blocked/:reason', () => {
  const routes = [
    { path: '/blocked/:reason', element: <AccountBlocked /> },
    { path: '/login', element: <Where /> },
    { path: '/', element: <Where /> },
  ];

  it.each([
    ['tenant-suspended', 'blocked.tenantSuspended.title'],
    ['branch-inactive', 'blocked.branchInactive.title'],
  ])('is reachable with no session (%s) and signs in again via /login', async (slug, key) => {
    useAuthStore.setState({ ready: true, user: null, accessToken: null });
    renderApp(createMemoryRouter(routes, { initialEntries: [`/blocked/${slug}`] }));
    expect(screen.getByText(T(key))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: T('blocked.signInAgain') }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/login');
  });

  it('an unknown reason goes home', async () => {
    renderApp(createMemoryRouter(routes, { initialEntries: ['/blocked/whatever'] }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/');
  });
});

describe('403 access-blocked in a session (api-client)', () => {
  function Admin() {
    const [msg, setMsg] = useState('');
    return (
      <button
        onClick={() =>
          void request('/reports/x', { auth: 'user' }).catch((e: Error) => setMsg(e.message))
        }
      >
        {msg || 'load'}
      </button>
    );
  }
  const adminRoutes = [
    {
      element: <RequireAdminAuth />,
      children: [{ path: '/admin', element: <Admin /> }],
    },
    { path: '/blocked/:reason', element: <AccountBlocked /> },
    { path: '/login', element: <Where /> },
  ];

  it('password session: clears the session and the query cache and shows /blocked/tenant-suspended', async () => {
    useAuthStore.setState({ ready: true, user: me('pwd'), accessToken: 'jwt' });
    queryClient.setQueryData(['reports', 'x'], { secret: 1 });
    mockApi([() => apiError(403, 'TENANT_SUSPENDED')]);
    renderApp(createMemoryRouter(adminRoutes, { initialEntries: ['/admin'] }));
    fireEvent.click(screen.getByRole('button', { name: 'load' }));
    expect(await screen.findByText(T('blocked.tenantSuspended.title'))).toBeInTheDocument();
    expect(useAuthStore.getState().user).toBeNull();
    expect(queryClient.getQueryData(['reports', 'x'])).toBeUndefined();
    expect(access.markAccessBlocked).not.toHaveBeenCalled();
  });

  it('password session: BRANCH_INACTIVE shows /blocked/branch-inactive', async () => {
    useAuthStore.setState({ ready: true, user: me('pwd', 'admin'), accessToken: 'jwt' });
    mockApi([() => apiError(403, 'BRANCH_INACTIVE')]);
    renderApp(createMemoryRouter(adminRoutes, { initialEntries: ['/admin'] }));
    fireEvent.click(screen.getByRole('button', { name: 'load' }));
    expect(await screen.findByText(T('blocked.branchInactive.title'))).toBeInTheDocument();
  });

  it('PIN session: marks access blocked and never clears the session or the device binding', async () => {
    useAuthStore.setState({ ready: true, user: me('pin', 'cashier'), accessToken: 'pin-jwt' });
    useDeviceStore.setState({ deviceToken: 'dev-token' });
    mockApi([() => apiError(403, 'BRANCH_INACTIVE')]);
    await expect(request('/orders', { auth: 'user' })).rejects.toMatchObject({
      code: 'BRANCH_INACTIVE',
    });
    await waitFor(() => expect(access.markAccessBlocked).toHaveBeenCalledWith('BRANCH_INACTIVE'));
    expect(useAuthStore.getState().user?.amr).toBe('pin');
    expect(useDeviceStore.getState().deviceToken).toBe('dev-token');
  });

  it('device token request: marks access blocked, keeps the binding', async () => {
    useDeviceStore.setState({ deviceToken: 'dev-token' });
    mockApi([() => apiError(403, 'TENANT_SUSPENDED')]);
    await expect(request('/device/staff', { auth: 'device' })).rejects.toMatchObject({
      code: 'TENANT_SUSPENDED',
    });
    await waitFor(() => expect(access.markAccessBlocked).toHaveBeenCalledWith('TENANT_SUSPENDED'));
    expect(useDeviceStore.getState().deviceToken).toBe('dev-token');
  });

  it('a plain 403 (no access code) changes nothing', async () => {
    useAuthStore.setState({ ready: true, user: me('pwd'), accessToken: 'jwt' });
    mockApi([() => apiError(403, 'FORBIDDEN', { reason: 'branch_scope' })]);
    await expect(request('/x', { auth: 'user' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(useAuthStore.getState().user).not.toBeNull();
    expect(access.markAccessBlocked).not.toHaveBeenCalled();
  });
});

describe('login (inline messages, no navigation)', () => {
  it.each([
    [apiError(403, 'TENANT_SUSPENDED'), 'login.errors.tenantSuspended'],
    [apiError(403, 'BRANCH_INACTIVE'), 'login.errors.branchInactive'],
    [
      apiError(401, 'INVALID_CREDENTIALS', { reason: 'temp_password_expired' }),
      'login.errors.tempPasswordExpired',
    ],
  ])('shows the message on /login', async (reply, key) => {
    useAuthStore.setState({ ready: true, user: null, accessToken: null });
    mockApi([() => reply]);
    renderApp(
      createMemoryRouter(
        [
          { path: '/login', element: <AdminLogin /> },
          { path: '/blocked/:reason', element: <Where /> },
        ],
        { initialEntries: ['/login'] },
      ),
    );
    fireEvent.change(screen.getByLabelText(T('login.email')), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText(T('login.password')), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('login.submit') }));
    expect(await screen.findByText(T(key))).toBeInTheDocument();
    expect(screen.queryByTestId('where')).toBeNull();
  });
});

describe('AccessBlockedGate (device surfaces)', () => {
  function Draft() {
    return <input aria-label="draft" defaultValue="" />;
  }
  const mount = () =>
    renderApp(
      createMemoryRouter(
        [{ element: <AccessBlockedGate />, children: [{ path: '/pos', element: <Draft /> }] }],
        { initialEntries: ['/pos'] },
      ),
    );

  it('hides without unmounting: a cart draft survives a block and the unblock', async () => {
    mount();
    const input = screen.getByLabelText('draft');
    fireEvent.change(input, { target: { value: '2 x burger' } });
    expect(screen.queryByTestId('access-blocked-gate')).toBeNull();

    act(() => useSyncStatus.setState({ blocked: 'TENANT_SUSPENDED' }));
    const gate = await screen.findByTestId('access-blocked-gate');
    expect(within(gate).getByText(T('blocked.tenantSuspended.title'))).toBeInTheDocument();
    const content = screen.getByTestId('access-gate-content');
    expect(content).toHaveAttribute('inert');
    expect(content).toHaveClass('hidden');
    // The very same DOM node, still holding the draft.
    expect(content.contains(input)).toBe(true);
    expect(input).toHaveValue('2 x burger');

    act(() => useSyncStatus.setState({ blocked: null }));
    await waitFor(() => expect(screen.queryByTestId('access-blocked-gate')).toBeNull());
    expect(screen.getByLabelText('draft')).toBe(input);
    expect(screen.getByLabelText('draft')).toHaveValue('2 x burger');
    expect(screen.getByTestId('access-gate-content')).not.toHaveAttribute('inert');
  });

  it('branch-inactive text, restores from meta on mount, "Check again" probes', async () => {
    useSyncStatus.setState({ blocked: 'BRANCH_INACTIVE' });
    mount();
    expect(await screen.findByText(T('blocked.branchInactive.title'))).toBeInTheDocument();
    await waitFor(() => expect(access.restoreAccessBlocked).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: T('blocked.checkAgain') }));
    await waitFor(() => expect(access.probeAccessNow).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(T('blocked.stillBlocked'))).toBeInTheDocument();
  });

  it('shows the Arabic copy', async () => {
    await act(() => i18n.changeLanguage('ar'));
    useSyncStatus.setState({ blocked: 'TENANT_SUSPENDED' });
    mount();
    expect(await screen.findByText('تم إيقاف الحساب مؤقتًا')).toBeInTheDocument();
  });
});
