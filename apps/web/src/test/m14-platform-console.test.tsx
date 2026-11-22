import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AccountPage } from '../features/platform/AccountPage';
import { LoginPage } from '../features/platform/LoginPage';
import { NewTenantPage } from '../features/platform/NewTenantPage';
import { PlatformLayout } from '../features/platform/PlatformLayout';
import { TenantDetailPage } from '../features/platform/TenantDetailPage';
import { TenantsPage } from '../features/platform/TenantsPage';
import { useAuthStore } from '../stores/auth-store';
import { usePlatformAuthStore } from '../stores/platform-auth-store';
import { platformRoutes } from '../features/platform/routes';
import { apiError, mockApi } from './admin-helpers';

const T = (k: string, o?: object): string => String(i18n.t(k, o as never));
const TID = '0198a000-0000-7000-8000-000000000001';
const OWNER = '0198a000-0000-7000-8000-0000000000a1';
const ADMIN = { id: 'a1', email: 'op@diyaf.sa', name: 'Op', deployEnv: 'demo' as const };

const tenant = (over: object = {}) => ({
  id: TID,
  slug: 'cafe-one',
  nameAr: 'مقهى',
  nameEn: 'Cafe One',
  vatNumber: '300000000000003',
  crNumber: null,
  logoUrl: null,
  timezone: 'Asia/Riyadh',
  currency: 'SAR',
  receiptFooterAr: null,
  receiptFooterEn: null,
  discountApprovalBp: 1000,
  status: 'active',
  suspendedAt: null,
  suspendedReason: null,
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  version: 1,
  owners: [
    {
      id: OWNER,
      nameAr: 'م',
      nameEn: 'Owner',
      email: 'o@cafe.sa',
      isActive: true,
      mustChangePassword: false,
      tempPasswordExpiresAt: null,
      lastLoginAt: null,
    },
  ],
  branches: [],
  ...over,
});
const item = (i: number) => ({
  id: `0198a000-0000-7000-8000-00000000${String(i).padStart(4, '0')}`,
  slug: `t-${i}`,
  nameAr: `عميل ${i}`,
  nameEn: `Client ${i}`,
  vatNumber: null,
  crNumber: null,
  status: 'active',
  suspendedAt: null,
  createdAt: '2026-11-01T10:00:00Z',
  ownerEmail: `o${i}@x.sa`,
  branchCount: 1,
});

let client: QueryClient;
function renderAt(path: string, ui: React.ReactNode, route = path) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={route} element={ui} />
            <Route path="*" element={<div data-testid="elsewhere" />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}
const signIn = () => usePlatformAuthStore.getState().setSession('ptok', ADMIN);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  usePlatformAuthStore.setState({ accessToken: null, admin: null, ready: false });
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('platform auth', () => {
  it('login stores the session in the platform store only and sends the platform token', async () => {
    const calls = mockApi([
      (c) => (c.path === '/health' ? undefined : undefined),
      (c) =>
        c.path === '/platform/auth/login'
          ? { json: { accessToken: 'ptok', expiresIn: 600, admin: ADMIN } }
          : undefined,
    ]);
    renderAt('/platform/login', <LoginPage />);
    fireEvent.change(screen.getByLabelText(T('login.email')), { target: { value: 'op@diyaf.sa' } });
    fireEvent.change(screen.getByLabelText(T('login.password')), {
      target: { value: 'x'.repeat(12) },
    });
    fireEvent.click(screen.getByRole('button', { name: T('login.submit') }));
    await waitFor(() => expect(usePlatformAuthStore.getState().accessToken).toBe('ptok'));
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
    expect(calls.some((c) => c.path === '/platform/auth/login')).toBe(true);
  });

  it('shows the lockout message after 5 failed sign-ins', async () => {
    mockApi([
      (c) => (c.path === '/platform/auth/login' ? apiError(401, 'INVALID_CREDENTIALS') : undefined),
    ]);
    renderAt('/platform/login', <LoginPage />);
    fireEvent.change(screen.getByLabelText(T('login.email')), { target: { value: 'op@diyaf.sa' } });
    fireEvent.change(screen.getByLabelText(T('login.password')), { target: { value: 'bad' } });
    for (let i = 1; i <= 5; i++) {
      fireEvent.click(screen.getByRole('button', { name: T('login.submit') }));
      await screen.findByText(T(i < 5 ? 'platform.login.invalid' : 'platform.login.locked'));
    }
  });

  it('layout redirects to login without a session and shows the demo ribbon with one', async () => {
    mockApi([
      (c) => (c.path === '/platform/auth/refresh' ? apiError(401, 'UNAUTHENTICATED') : undefined),
    ]);
    const r = renderAt('/platform', <PlatformLayout />);
    await screen.findByTestId('elsewhere');
    r.unmount();
    signIn();
    renderAt('/platform', <PlatformLayout />);
    expect(await screen.findByTestId('demo-ribbon')).toHaveTextContent(T('platform.demoRibbon'));
    usePlatformAuthStore.getState().setSession('ptok', { ...ADMIN, deployEnv: 'production' });
  });

  it('route list is lazy and complete', () => {
    const paths = platformRoutes.flatMap((r) => [
      r.path,
      ...(r.children ?? []).map((c) => c.path ?? 'index'),
    ]);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/platform/login',
        '/platform',
        'index',
        'tenants/new',
        'tenants/:id',
        'audit',
        'account',
      ]),
    );
  });

  it('change password validates the 12 character minimum', async () => {
    signIn();
    const calls = mockApi([]);
    renderAt('/platform/account', <AccountPage />);
    fireEvent.change(screen.getByLabelText(T('platform.account.current')), {
      target: { value: 'oldpassword12' },
    });
    fireEvent.change(screen.getByLabelText(T('platform.account.new')), {
      target: { value: 'short' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('common.save') }));
    expect((await screen.findAllByText(T('platform.account.rule'))).length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('tenants list', () => {
  it('searches with q and pages with the cursor', async () => {
    signIn();
    const calls = mockApi([
      (c) => {
        if (!c.path.startsWith('/platform/tenants')) return undefined;
        if (c.path.includes('cursor=v1%3A1'))
          return { json: { items: [item(2)], nextCursor: null } };
        if (c.path.includes('q=cafe')) return { json: { items: [item(3)], nextCursor: null } };
        return { json: { items: [item(1)], nextCursor: 'v1:1' } };
      },
    ]);
    renderAt('/platform', <TenantsPage />);
    expect(await screen.findByText('Client 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: T('platform.tenants.more') }));
    expect(await screen.findByText('Client 2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(T('platform.tenants.search')), {
      target: { value: 'cafe' },
    });
    expect(await screen.findByText('Client 3')).toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('q=cafe'))).toBe(true);
    expect(calls[0]!.path).toContain('limit=30');
  });

  it('renders in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    signIn();
    mockApi([
      (c) =>
        c.path.startsWith('/platform/tenants')
          ? { json: { items: [item(1)], nextCursor: null } }
          : undefined,
    ]);
    renderAt('/platform', <TenantsPage />);
    expect(await screen.findByText('عميل 1')).toBeInTheDocument();
    expect(screen.getByText(T('platform.tenants.title'))).toBeInTheDocument();
  });
});

describe('create tenant', () => {
  it('shows the temporary password once and it is gone after navigation', async () => {
    signIn();
    const created = {
      tenant: tenant(),
      ownerId: OWNER,
      temporaryPassword: 'abcd-efgh-jkmn',
      temporaryPasswordExpiresAt: '2026-11-25T10:00:00Z',
    };
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path === '/platform/tenants'
          ? { status: 201, json: created }
          : undefined,
    ]);
    const r = renderAt('/platform/tenants/new', <NewTenantPage />);
    const set = (label: string, v: string, i = 0) =>
      fireEvent.change(screen.getAllByLabelText(label)[i]!, { target: { value: v } });
    set(T('platform.fields.nameAr'), 'مقهى', 0);
    set(T('platform.fields.nameEn'), 'Cafe One', 0);
    expect((screen.getByLabelText(T('platform.fields.slug')) as HTMLInputElement).value).toBe(
      'cafe-one',
    );
    set(T('platform.fields.vat'), '300000000000003');
    set(T('platform.fields.nameAr'), 'فرع', 1);
    set(T('platform.fields.nameEn'), 'Main', 1);
    set(T('platform.fields.nameAr'), 'م', 2);
    set(T('platform.fields.nameEn'), 'Owner', 2);
    set(T('login.email'), 'o@cafe.sa');
    fireEvent.click(screen.getByRole('button', { name: T('platform.new.submit') }));
    expect(await screen.findByTestId('temp-password')).toHaveTextContent('abcd-efgh-jkmn');
    const body = calls.find((c) => c.method === 'POST')!.body as {
      slug: string;
      owner: { email: string };
    };
    expect(body.slug).toBe('cafe-one');
    // not kept in the query cache, nor storage
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('abcd-efgh');
    expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(
      'abcd-efgh',
    );
    r.unmount();
    renderAt('/platform/tenants/new', <NewTenantPage />);
    expect(screen.queryByText('abcd-efgh-jkmn')).toBeNull();
  });

  it('blocks submit on an invalid VAT number', async () => {
    signIn();
    const calls = mockApi([]);
    renderAt('/platform/tenants/new', <NewTenantPage />);
    fireEvent.change(screen.getByLabelText(T('platform.fields.vat')), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: T('platform.new.submit') }));
    expect(await screen.findByText(T('platform.validation.vatNumber'))).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});

describe('tenant detail', () => {
  const routeFor = (t = tenant()) => [
    (c: { method: string; path: string }) =>
      c.method === 'GET' && c.path === `/platform/tenants/${TID}` ? { json: t } : undefined,
    (c: { method: string; path: string }) =>
      c.path.includes('/usage')
        ? {
            json: {
              tenantId: TID,
              asOf: t.createdAt,
              branches: { active: 1, inactive: 0 },
              devices: { pos: 1, kds: 0, revoked: 0 },
              users: { active: 2, byRole: {} },
              invoices30d: 5,
              creditNotes30d: 0,
              lastDeviceSeenAt: null,
              lastPushAt: null,
              lastOwnerLoginAt: null,
            },
          }
        : undefined,
    (c: { method: string; path: string }) =>
      c.path.startsWith('/platform/audit') ? { json: { items: [], nextCursor: null } } : undefined,
  ];

  it('requires a reason to suspend, then suspends', async () => {
    signIn();
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path.endsWith('/suspend')
          ? { json: tenant({ status: 'suspended', suspendedReason: 'unpaid', version: 2 }) }
          : undefined,
      ...routeFor(),
    ]);
    renderAt(`/platform/tenants/${TID}`, <TenantDetailPage />, '/platform/tenants/:id');
    fireEvent.click(await screen.findByRole('button', { name: T('platform.detail.suspend') }));
    fireEvent.click(await screen.findByRole('button', { name: T('platform.suspend.confirm') }));
    expect(await screen.findByText(T('platform.suspend.reasonRequired'))).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/suspend'))).toBe(false);
    fireEvent.change(screen.getByLabelText(T('platform.suspend.reason')), {
      target: { value: 'unpaid' },
    });
    fireEvent.change(screen.getByLabelText(T('platform.suspend.typeName', { name: 'Cafe One' })), {
      target: { value: 'Cafe One' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('platform.suspend.confirm') }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/suspend'))?.body).toEqual({ reason: 'unpaid' }),
    );
    expect(
      await screen.findByRole('button', { name: T('platform.detail.reactivate') }),
    ).toBeInTheDocument();
  });

  it('resets an owner password and shows it once', async () => {
    signIn();
    mockApi([
      (c) =>
        c.method === 'POST' && c.path.endsWith('/reset-password')
          ? {
              json: {
                userId: OWNER,
                email: 'o@cafe.sa',
                temporaryPassword: 'wxyz-2345-abcd',
                temporaryPasswordExpiresAt: '2026-11-25T10:00:00Z',
              },
            }
          : undefined,
      ...routeFor(),
    ]);
    renderAt(`/platform/tenants/${TID}`, <TenantDetailPage />, '/platform/tenants/:id');
    fireEvent.click(await screen.findByRole('button', { name: T('platform.owner.reset') }));
    const buttons = await screen.findAllByRole('button', { name: T('platform.owner.reset') });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(await screen.findByTestId('temp-password')).toHaveTextContent('wxyz-2345-abcd');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: T('platform.temp.done') }));
    });
    await waitFor(() => expect(screen.queryByText('wxyz-2345-abcd')).toBeNull());
  });
});
