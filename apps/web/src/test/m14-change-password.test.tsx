import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { RouterProvider, createMemoryRouter, useLocation } from 'react-router';
import i18n from '../i18n';
import { RequireAdminAuth, RequireOwnerAdmin } from '../app/guards';
import { AdminLogin } from '../features/auth/AdminLogin';
import { ChangePassword } from '../features/auth/ChangePassword';
import { queryClient } from '../lib/query-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import type { Me } from '../lib/types';
import { apiError, mockApi } from './admin-helpers';

const T = (k: string, o?: object): string => String(i18n.t(k, o as never));

const ME: Me = {
  id: 'u1',
  tenantId: 't1',
  branchId: null,
  role: 'owner',
  nameAr: 'م',
  nameEn: 'U',
  email: null,
  deviceId: null,
  amr: 'pwd',
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
  mustChangePassword: true,
};

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
const adminRoutes = [
  {
    element: <RequireAdminAuth />,
    children: [
      { path: '/change-password', element: <ChangePassword /> },
      { path: '/device-setup', element: <Where /> },
      {
        path: '/admin',
        element: <Where />,
        children: [
          { path: 'menu', element: <Where /> },
          { element: <RequireOwnerAdmin />, children: [{ path: 'staff', element: <Where /> }] },
        ],
      },
    ],
  },
  { path: '/login', element: <AdminLogin /> },
];

function mount(path: string) {
  const router = createMemoryRouter(adminRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return router;
}

const fill = (current: string, next: string, confirm: string) => {
  fireEvent.change(screen.getByLabelText(T('changePassword.temporary')), {
    target: { value: current },
  });
  fireEvent.change(screen.getByLabelText(T('changePassword.new')), { target: { value: next } });
  fireEvent.change(screen.getByLabelText(T('changePassword.confirm')), {
    target: { value: confirm },
  });
  fireEvent.click(screen.getByRole('button', { name: T('changePassword.submit') }));
};

beforeEach(async () => {
  useDeviceStore.setState({ loaded: true, deviceToken: null });
  useAuthStore.setState({ ready: true, user: ME, accessToken: 'pwc-jwt' });
  await act(() => i18n.changeLanguage('en'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('mustChangePassword (#165)', () => {
  it.each(['/admin', '/admin/menu', '/admin/staff', '/device-setup'])(
    'redirects %s to /change-password',
    async (path) => {
      const router = mount(path);
      expect(
        await screen.findByRole('heading', { name: T('changePassword.title') }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/change-password');
    },
  );

  it('a normal session reaches the back office', async () => {
    useAuthStore.setState({ user: { ...ME, mustChangePassword: false } });
    mount('/admin/menu');
    expect(await screen.findByTestId('where')).toHaveTextContent('/admin/menu');
  });

  it('login with a temporary password lands on /change-password', async () => {
    useAuthStore.setState({ user: null, accessToken: null });
    mockApi([
      (c) =>
        c.path === '/auth/login'
          ? { json: { accessToken: 'pwc-jwt', expiresIn: 900, user: ME } }
          : undefined,
    ]);
    const router = mount('/login');
    fireEvent.change(screen.getByLabelText(T('login.email')), { target: { value: 'o@x.co' } });
    fireEvent.change(screen.getByLabelText(T('login.password')), {
      target: { value: 'Temp-1234' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('login.submit') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/change-password'));
  });
});

describe('change password form', () => {
  it('validates locally: mismatch, short, same as current; nothing is sent', async () => {
    mount('/admin');
    const calls = mockApi([]);
    await screen.findByLabelText(T('changePassword.new'));
    fill('Temp-1234', 'longenough1', 'different1');
    expect(await screen.findByText(T('changePassword.errors.mismatch'))).toBeInTheDocument();
    fill('Temp-1234', 'short', 'short');
    expect(await screen.findByText(T('validation.password'))).toBeInTheDocument();
    fill('Temp-1234', 'Temp-1234', 'Temp-1234');
    expect(await screen.findByText(T('changePassword.errors.same'))).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('success: sends both passwords, stores the new session and leaves for /admin', async () => {
    const fresh = { ...ME, mustChangePassword: false };
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path === '/auth/change-password'
          ? { json: { accessToken: 'clean-jwt', expiresIn: 900, user: fresh } }
          : undefined,
    ]);
    const router = mount('/admin');
    await screen.findByLabelText(T('changePassword.new'));
    fill('Temp-1234', 'My-new-pass-1', 'My-new-pass-1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(calls[0]!.body).toEqual({ currentPassword: 'Temp-1234', newPassword: 'My-new-pass-1' });
    expect(useAuthStore.getState().accessToken).toBe('clean-jwt');
    expect(useAuthStore.getState().user?.mustChangePassword).toBe(false);
  });

  it('a wrong current password is a field error, not a sign-out', async () => {
    mockApi([
      (c) =>
        c.path === '/auth/change-password' ? apiError(401, 'INVALID_CREDENTIALS') : undefined,
    ]);
    mount('/admin');
    await screen.findByLabelText(T('changePassword.new'));
    fill('nope', 'My-new-pass-1', 'My-new-pass-1');
    expect(await screen.findByText(T('changePassword.errors.currentWrong'))).toBeInTheDocument();
    expect(useAuthStore.getState().user).not.toBeNull();
  });

  it('works in Arabic', async () => {
    await act(() => i18n.changeLanguage('ar'));
    mount('/admin');
    expect(await screen.findByText('تغيير كلمة المرور', { selector: 'h2' })).toBeInTheDocument();
  });
});
