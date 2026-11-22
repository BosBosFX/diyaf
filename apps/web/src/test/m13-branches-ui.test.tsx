import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import i18n from '../i18n';
import { BranchesPage } from '../features/admin/BranchesPage';
import { DevicesPage } from '../features/admin/DevicesPage';
import { FloorPage } from '../features/admin/FloorPage';
import { ItemsPanel } from '../features/admin/ItemsPanel';
import { CategoriesPanel } from '../features/admin/CategoriesPanel';
import { SettingsPage } from '../features/admin/SettingsPage';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { BRANCH_SCOPE_STORAGE_KEY, useBranchScopeStore } from '../lib/branch-scope';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { apiError, mockApi, renderAdmin } from './admin-helpers';

const T = (k: string, o?: object): string => String(i18n.t(k, o as never));
const B1 = '0198a000-0000-7000-8000-000000000001';
const B2 = '0198a000-0000-7000-8000-000000000002';
const CAT = '0198a000-0000-7000-8000-0000000000c1';
const ITEM = '0198a000-0000-7000-8000-0000000000e1';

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
  phone: '0112345678',
  isActive: true,
  version: 1,
  ...over,
});
const TWO = [branch(B1, 'B01'), branch(B2, 'B02')];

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
const store = (scope: string) => {
  localStorage.setItem(BRANCH_SCOPE_STORAGE_KEY, JSON.stringify({ v: 1, userId: ME.id, scope }));
};
const get = (prefix: string, json: unknown) => (c: { method: string; path: string }) =>
  c.method === 'GET' && c.path.startsWith(prefix) ? { json } : undefined;
const branches = (items: unknown[]) => get('/branches', { items });

beforeEach(async () => {
  localStorage.clear();
  useBranchScopeStore.setState({ stored: null });
  await act(() => i18n.changeLanguage('ar'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('floor (one branch per screen)', () => {
  it('asks to choose a branch while the scope is all and never calls /areas', async () => {
    signIn();
    const calls = mockApi([branches(TWO)]);
    renderAdmin(<FloorPage />);
    expect(await screen.findByTestId('choose-branch')).toBeInTheDocument();
    expect(screen.getByText(T('branchScope.choose'))).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/areas'))).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'فرع B02' }));
    await waitFor(() => expect(calls.some((c) => c.path === `/areas?branchId=${B2}`)).toBe(true));
    expect(calls.some((c) => c.path === `/tables?branchId=${B2}`)).toBe(true);
  });

  it('a branch-bound admin loads its own branch directly', async () => {
    signIn({ role: 'admin', branchId: B2 });
    const calls = mockApi([
      branches([TWO[1]]),
      get('/areas', { items: [] }),
      get('/tables', { items: [] }),
    ]);
    renderAdmin(<FloorPage />);
    await waitFor(() => expect(calls.some((c) => c.path === `/areas?branchId=${B2}`)).toBe(true));
    expect(screen.queryByTestId('choose-branch')).toBeNull();
  });
});

describe('menu: read-only for a branch-bound admin, availability toggles per branch', () => {
  const cat = {
    id: CAT,
    nameAr: 'مشروبات',
    nameEn: 'Drinks',
    color: null,
    imageUrl: null,
    sortOrder: 0,
    isActive: true,
    version: 1,
  };
  const item = {
    id: ITEM,
    categoryId: CAT,
    nameAr: 'شاي',
    nameEn: 'Tea',
    descriptionAr: null,
    descriptionEn: null,
    price: 500,
    vatRateBp: 1500,
    imageUrl: null,
    stationId: null,
    sku: null,
    sortOrder: 0,
    isActive: true,
    version: 1,
    modifierGroups: [],
  };
  const menuApi = [
    get('/categories', { items: [cat] }),
    get('/items', { items: [item] }),
    get('/stations', { items: [] }),
    get('/modifier-groups', { items: [] }),
  ];

  it('hides create / edit / delete for a branch-bound admin but keeps the toggle', async () => {
    signIn({ role: 'admin', branchId: B2 });
    mockApi([
      branches([TWO[1]]),
      get('/menu-availability', {
        branchId: B2,
        unavailableCategoryIds: [],
        unavailableItemIds: [ITEM],
      }),
      ...menuApi,
    ]);
    renderAdmin(<ItemsPanel />);
    expect(await screen.findByText('شاي')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('items.new') })).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(`^${T('common.edit')}`) })).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(`^${T('common.delete')}`) })).toBeNull();
    expect(screen.getByText(T('menu.readOnlyHint'))).toBeInTheDocument();
    const toggle = await screen.findByRole('switch', {
      name: T('availability.availableIn', { branch: 'فرع B02' }),
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('the owner keeps full editing and flips availability with a PUT for the chosen branch', async () => {
    signIn();
    store(B1);
    const calls = mockApi([
      branches(TWO),
      (c) =>
        c.method === 'PUT' && c.path === `/menu-availability?branchId=${B1}`
          ? {
              json: {
                branchId: B1,
                unavailableCategoryIds: [],
                unavailableItemIds: [ITEM],
              },
            }
          : undefined,
      get('/menu-availability', {
        branchId: B1,
        unavailableCategoryIds: [],
        unavailableItemIds: [],
      }),
      ...menuApi,
    ]);
    renderAdmin(<ItemsPanel />);
    expect(await screen.findByRole('button', { name: T('items.new') })).toBeInTheDocument();
    const toggle = await screen.findByRole('switch', {
      name: T('availability.availableIn', { branch: 'فرع B01' }),
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({
      changes: [{ itemId: ITEM, isAvailable: false }],
    });
    await waitFor(() =>
      expect(
        screen.getByRole('switch', {
          name: T('availability.availableIn', { branch: 'فرع B01' }),
        }),
      ).toHaveAttribute('aria-checked', 'false'),
    );
  });

  it('shows a pick-a-branch hint instead of toggles while the scope is all', async () => {
    signIn();
    mockApi([branches(TWO), ...menuApi]);
    renderAdmin(<CategoriesPanel />);
    expect(await screen.findByTestId('availability-hint')).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /متوفر في/ })).toBeNull();
  });
});

describe('branches page', () => {
  it('lists branches with code, CR and status; deactivate shows the 409 reasons', async () => {
    signIn();
    const calls = mockApi([
      (c) =>
        c.method === 'PATCH' && c.path === `/branches/${B2}`
          ? apiError(409, 'CONFLICT', {
              reason: 'has_dependants',
              dependants: { devices: 2, shifts: 1 },
            })
          : undefined,
      branches(TWO),
    ]);
    renderAdmin(<BranchesPage />);
    expect(
      await screen.findAllByText('0112345678', { selector: 'bdi', exact: false }),
    ).toHaveLength(2);
    expect(screen.getAllByText('فرع B01').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: `${T('branches.deactivate')}: فرع B02` }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: T('branches.deactivate') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      version: 1,
      isActive: false,
    });
    expect(
      await within(dialog).findByText(
        T('adminErrors.branchHasDependants', {
          list: `${T('adminErrors.dependants.devices', { n: 2 })}، ${T('adminErrors.dependants.shifts', { n: 1 })}`,
        }),
      ),
    ).toBeInTheDocument();
  });

  it('shows the last-branch refusal', async () => {
    signIn();
    mockApi([
      (c) =>
        c.method === 'PATCH' ? apiError(409, 'CONFLICT', { reason: 'last_branch' }) : undefined,
      branches([branch(B1, 'B01')]),
    ]);
    renderAdmin(<BranchesPage />);
    fireEvent.click(
      await screen.findByRole('button', { name: `${T('branches.deactivate')}: فرع B01` }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: T('branches.deactivate') }));
    expect(await within(dialog).findByText(T('adminErrors.lastBranch'))).toBeInTheDocument();
  });

  it('creates a branch with name, phone and CR (empty optionals are omitted)', async () => {
    signIn();
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path === '/branches'
          ? { status: 201, json: branch(B2, 'B02') }
          : undefined,
      branches([branch(B1, 'B01')]),
    ]);
    renderAdmin(<BranchesPage />);
    fireEvent.click(await screen.findByRole('button', { name: T('branches.new') }));
    fireEvent.change(await screen.findByLabelText(T('fields.nameAr')), {
      target: { value: 'فرع الدمام' },
    });
    fireEvent.change(screen.getByLabelText(T('fields.nameEn')), {
      target: { value: 'Dammam branch' },
    });
    fireEvent.change(screen.getByLabelText(T('settings.phone')), {
      target: { value: '0138888888' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('common.save') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      nameAr: 'فرع الدمام',
      nameEn: 'Dammam branch',
      phone: '0138888888',
    });
  });

  it('a branch-bound admin gets one edit form: no create, no deactivate', async () => {
    signIn({ role: 'admin', branchId: B2 });
    const calls = mockApi([
      (c) => (c.method === 'PATCH' ? { json: branch(B2, 'B02', { version: 2 }) } : undefined),
      branches([TWO[1]]),
    ]);
    renderAdmin(<BranchesPage />);
    const nameAr = (await screen.findByLabelText(T('fields.nameAr'))) as HTMLInputElement;
    expect(nameAr.value).toBe('فرع B02');
    expect(screen.queryByRole('button', { name: T('branches.new') })).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(T('branches.deactivate')) })).toBeNull();
    fireEvent.change(nameAr, { target: { value: 'فرع جدة' } });
    fireEvent.click(screen.getByRole('button', { name: T('common.save') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const body = calls.find((c) => c.method === 'PATCH')!.body as Record<string, unknown>;
    expect(body.nameAr).toBe('فرع جدة');
    expect(body.version).toBe(1);
    expect('isActive' in body).toBe(false);
  });
});

describe('devices list', () => {
  const dev = (id: string, branchId: string) => ({
    id,
    branchId,
    code: id === 'd1' ? 'P01' : 'J01',
    name: `Dev ${id}`,
    type: 'pos',
    stationId: null,
    lastSeenAt: null,
    revokedAt: null,
    version: 1,
    pendingOps: 0,
    pendingReportedAt: null,
  });
  it('shows a Branch column for all branches and filters by the chosen branch', async () => {
    signIn();
    const calls = mockApi([
      branches(TWO),
      get('/devices', { items: [dev('d1', B1), dev('d2', B2)] }),
      get('/stations', { items: [] }),
    ]);
    renderAdmin(<DevicesPage />);
    expect(await screen.findByRole('columnheader', { name: T('devices.branch') })).toBeVisible();
    expect(screen.getByText('فرع B02')).toBeInTheDocument();
    expect(calls.find((c) => c.path.startsWith('/devices'))!.path).toBe('/devices');
  });
  it('requests ?branchId= when a branch is chosen (no Branch column)', async () => {
    signIn();
    store(B1);
    const calls = mockApi([
      branches(TWO),
      get('/devices', { items: [dev('d1', B1)] }),
      get('/stations', { items: [] }),
    ]);
    renderAdmin(<DevicesPage />);
    await screen.findByText('Dev d1');
    expect(calls.some((c) => c.path === `/devices?branchId=${B1}`)).toBe(true);
    expect(screen.queryByRole('columnheader', { name: T('devices.branch') })).toBeNull();
  });
});

describe('settings is the tenant section only', () => {
  it('has no branch fields and links to Branches', async () => {
    signIn();
    mockApi([
      get('/settings', {
        tenant: {
          id: 't1',
          nameAr: 'ضياف',
          nameEn: 'Diyaf',
          vatNumber: '300000000000003',
          crNumber: '1010101010',
          logoUrl: null,
          receiptFooterAr: null,
          receiptFooterEn: null,
          timezone: 'Asia/Riyadh',
          currency: 'SAR',
          discountApprovalBp: 1000,
          version: 3,
        },
        branch: branch(B1, 'B01'),
      }),
    ]);
    renderAdmin(<SettingsPage />);
    await screen.findByLabelText(T('settings.vatNumber'));
    expect(screen.queryByLabelText(T('settings.city'))).toBeNull();
    expect(screen.getByRole('link', { name: T('settings.branchLink') })).toHaveAttribute(
      'href',
      '/admin/branches',
    );
  });
});

describe('dashboard per-branch card', () => {
  const today = {
    sales: 100000,
    refunds: 0,
    netSales: 100000,
    orders: 12,
    averageTicket: 8333,
    vat: 13043,
  };
  const summary = (byBranch?: unknown) => ({
    businessDate: '2026-11-22',
    branchId: null,
    branch: null,
    generatedAt: '2026-11-22T10:00:00.000Z',
    currency: 'SAR',
    today,
    yesterday: { netSales: 90000, orders: 10 },
    topItems: [],
    trend: Array.from({ length: 7 }, (_, i) => ({
      businessDate: `2026-11-${String(16 + i).padStart(2, '0')}`,
      netSales: 1000,
      orders: 1,
    })),
    openShifts: 2,
    ...(byBranch ? { byBranch } : {}),
  });
  const rows = [
    {
      id: B1,
      code: 'B01',
      nameAr: 'فرع الرياض',
      nameEn: 'Riyadh',
      netSales: 60000,
      orders: 7,
      openShifts: 1,
    },
    {
      id: B2,
      code: 'B02',
      nameAr: 'فرع جدة',
      nameEn: 'Jeddah',
      netSales: 40000,
      orders: 5,
      openShifts: 1,
    },
  ];
  it('shows it for all branches with 2+ rows', async () => {
    signIn();
    mockApi([branches(TWO), get('/dashboard/summary', summary(rows))]);
    renderAdmin(<DashboardPage />);
    const card = await screen.findByTestId('by-branch');
    expect(within(card).getByText('فرع جدة')).toBeInTheDocument();
    expect(within(card).getByText('فرع الرياض')).toBeInTheDocument();
  });
  it('is absent for a single-branch scope, and the request carries ?branchId=', async () => {
    signIn();
    store(B1);
    const calls = mockApi([branches(TWO), get('/dashboard/summary', summary())]);
    renderAdmin(<DashboardPage />);
    await screen.findByText(T('dashboard.todaySales'));
    expect(screen.queryByTestId('by-branch')).toBeNull();
    expect(calls.some((c) => c.path === `/dashboard/summary?branchId=${B1}`)).toBe(true);
  });
});
