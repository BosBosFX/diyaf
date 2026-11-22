import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import i18n from '../i18n';
import { RegisterDevice } from '../features/auth/RegisterDevice';
import { StaffPage } from '../features/admin/StaffPage';
import { BRANCH_SCOPE_STORAGE_KEY, useBranchScopeStore } from '../lib/branch-scope';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockApi, renderAdmin } from './admin-helpers';
import { resetAll } from './sync-fixtures';

const T = (k: string) => i18n.t(k);
const B1 = '0198a000-0000-7000-8000-000000000001';
const B2 = '0198a000-0000-7000-8000-000000000002';
const branch = (id: string, code: string) => ({
  id,
  code,
  nameAr: `فرع ${code}`,
  nameEn: `Branch ${code}`,
  street: null,
  buildingNo: null,
  district: null,
  city: null,
  postalCode: null,
  additionalNo: null,
  phone: null,
  isActive: true,
  version: 1,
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
const signIn = (over: Partial<Me> = {}) =>
  useAuthStore.setState({ user: { ...ME, ...over }, ready: true });
const branchesApi = (items: unknown[]) => (c: { method: string; path: string }) =>
  c.method === 'GET' && c.path.startsWith('/branches') ? { json: { items } } : undefined;

beforeEach(async () => {
  localStorage.clear();
  useBranchScopeStore.setState({ stored: null });
  await resetAll({ register: false });
  await act(() => i18n.changeLanguage('ar'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

function renderSetup() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <RegisterDevice />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

const created = (branchId: string) => ({
  status: 201,
  json: {
    device: {
      id: 'dev-1',
      branchId,
      code: 'P01',
      name: 'Till',
      type: 'pos',
      stationId: null,
      lastSeenAt: null,
      revokedAt: null,
      version: 1,
    },
    deviceToken: 'dvt_x',
    invoiceChain: { lastCounter: 0, lastHash: 'h' },
  },
});

describe('device setup: branch select', () => {
  it('offers the active branches, defaults to the first by code and sends the choice', async () => {
    signIn();
    const calls = mockApi([
      (c) => (c.method === 'POST' && c.path === '/devices' ? created(B2) : undefined),
      branchesApi([branch(B1, 'B01'), branch(B2, 'B02')]),
    ]);
    renderSetup();
    const select = (await screen.findByLabelText(T('device.branch'))) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe(B1));
    fireEvent.change(select, { target: { value: B2 } });
    fireEvent.change(screen.getByLabelText(new RegExp(T('device.name'))), {
      target: { value: 'Till' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('device.submit') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      name: 'Till',
      type: 'pos',
      branchId: B2,
    });
  });

  it('defaults to the scope branch', async () => {
    signIn();
    localStorage.setItem(
      BRANCH_SCOPE_STORAGE_KEY,
      JSON.stringify({ v: 1, userId: ME.id, scope: B2 }),
    );
    mockApi([branchesApi([branch(B1, 'B01'), branch(B2, 'B02')])]);
    renderSetup();
    const select = (await screen.findByLabelText(T('device.branch'))) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe(B2));
  });

  it('has no select for a branch-bound admin or a single-branch tenant', async () => {
    signIn({ role: 'admin', branchId: B2 });
    mockApi([branchesApi([branch(B2, 'B02')])]);
    const { unmount } = renderSetup();
    await screen.findByLabelText(new RegExp(T('device.name')));
    await act(async () => {});
    expect(screen.queryByLabelText(T('device.branch'))).toBeNull();
    unmount();

    signIn();
    mockApi([branchesApi([branch(B1, 'B01')])]);
    renderSetup();
    await screen.findByLabelText(new RegExp(T('device.name')));
    await act(async () => {});
    expect(screen.queryByLabelText(T('device.branch'))).toBeNull();
  });
});

describe('staff form: branch select', () => {
  it('defaults to the scope branch and is sent on create; "all branches" = null', async () => {
    signIn();
    localStorage.setItem(
      BRANCH_SCOPE_STORAGE_KEY,
      JSON.stringify({ v: 1, userId: ME.id, scope: B2 }),
    );
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path === '/users' ? { status: 201, json: { id: 'x' } } : undefined,
      branchesApi([branch(B1, 'B01'), branch(B2, 'B02')]),
      (c) =>
        c.method === 'GET' && c.path.startsWith('/users') ? { json: { items: [] } } : undefined,
    ]);
    renderAdmin(<StaffPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: T('staff.new') }))[0]!);
    const select = (await screen.findByLabelText(T('staff.branch'))) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe(B2));
    expect(calls.some((c) => c.path === `/users?branchId=${B2}`)).toBe(true);
    fireEvent.change(await screen.findByLabelText(T('fields.nameAr')), {
      target: { value: 'سارة' },
    });
    fireEvent.change(screen.getByLabelText(T('fields.nameEn')), { target: { value: 'Sara' } });
    fireEvent.change(screen.getByLabelText(new RegExp(T('staff.pinLabel'))), {
      target: { value: '4821' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('common.save') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({
      role: 'cashier',
      branchId: B2,
    });
  });

  it('a branch-bound admin has no branch select', async () => {
    signIn({ role: 'admin', branchId: B2 });
    mockApi([
      branchesApi([branch(B2, 'B02')]),
      (c) =>
        c.method === 'GET' && c.path.startsWith('/users') ? { json: { items: [] } } : undefined,
    ]);
    renderAdmin(<StaffPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: T('staff.new') }))[0]!);
    await screen.findByLabelText(T('fields.nameAr'));
    expect(screen.queryByLabelText(T('staff.branch'))).toBeNull();
  });
});
