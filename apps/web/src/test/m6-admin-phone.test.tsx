import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, Route, RouterProvider, Routes } from 'react-router';
import i18n from '../i18n';
import { AdminLayout } from '../components/layout/AdminLayout';
import { DevicesPage } from '../features/admin/DevicesPage';
import { ItemsPanel } from '../features/admin/ItemsPanel';
import { StaffPage } from '../features/admin/StaffPage';
import { ExpensesPage } from '../features/expenses/ExpensesPage';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockApi, renderAdmin } from './admin-helpers';
import { mockBreakpoint } from './utils/viewport';

const T = (k: string) => i18n.t(k);
const ID = (n: number) => `0198a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

let restore: () => void = () => {};
beforeEach(async () => {
  restore = mockBreakpoint('phone');
  await act(() => i18n.changeLanguage('ar'));
});
afterEach(() => {
  restore();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

const list =
  (prefix: string, items: unknown[], extra: object = {}) =>
  (c: { method: string; path: string }) =>
    c.method === 'GET' && c.path.startsWith(prefix)
      ? { json: { items, nextCursor: null, ...extra } }
      : undefined;

describe('phone card lists', () => {
  it('staff: cards with always-visible actions, no table', async () => {
    useAuthStore.setState({
      user: { id: ID(99), role: 'owner', nameAr: 'م', nameEn: 'O' } as Me,
      ready: true,
    });
    mockApi([
      list('/users', [
        {
          id: ID(1),
          branchId: null,
          nameAr: 'سارة',
          nameEn: 'Sara',
          email: null,
          role: 'cashier',
          isActive: true,
          hasPassword: false,
          hasPin: true,
          lastLoginAt: null,
          version: 1,
        },
      ]),
    ]);
    renderAdmin(<StaffPage />);
    const cards = await screen.findByRole('list', { name: T('pages.staff') });
    expect(screen.queryByRole('table')).toBeNull();
    const card = within(cards).getByText('سارة').closest('li')!;
    expect(within(card).getByRole('button', { name: /تعديل/ })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /حذف/ })).toBeInTheDocument();
  });

  it('devices: cards with the demo-history badge and revoke action', async () => {
    mockApi([
      list('/devices', [
        {
          id: ID(2),
          branchId: ID(3),
          code: 'P01',
          name: 'Cashier 1',
          type: 'pos',
          stationId: null,
          lastSeenAt: null,
          revokedAt: null,
          version: 1,
          pendingOps: null,
          pendingReportedAt: null,
        },
        {
          id: ID(4),
          branchId: ID(3),
          code: 'H01',
          name: 'History',
          type: 'pos',
          stationId: null,
          lastSeenAt: null,
          revokedAt: '2026-11-01T00:00:00.000Z',
          version: 1,
          pendingOps: null,
          pendingReportedAt: null,
        },
      ]),
      list('/stations', []),
    ]);
    renderAdmin(<DevicesPage />);
    const cards = await screen.findByRole('list', { name: T('pages.devices') });
    expect(screen.queryByRole('table')).toBeNull();
    const h01 = within(cards).getByText('History').closest('li')!;
    expect(within(h01).getByText(T('devices.demoHistory'))).toBeInTheDocument();
    expect(within(h01).queryByRole('button')).toBeNull();
    const p01 = within(cards).getByText('Cashier 1').closest('li')!;
    expect(within(p01).getByRole('button', { name: /إيقاف الجهاز/ })).toBeInTheDocument();
  });

  it('items: cards without the table/cards switch', async () => {
    mockApi([
      list('/categories', [
        {
          id: ID(5),
          nameAr: 'مشروبات',
          nameEn: 'Drinks',
          color: null,
          imageUrl: null,
          sortOrder: 0,
          isActive: true,
          version: 1,
        },
      ]),
      list('/items', [
        {
          id: ID(6),
          categoryId: ID(5),
          nameAr: 'شاي',
          nameEn: 'Tea',
          descriptionAr: null,
          descriptionEn: null,
          price: 1000,
          vatRateBp: 1500,
          imageUrl: null,
          stationId: null,
          sku: null,
          sortOrder: 0,
          isActive: true,
          version: 4,
          modifierGroups: [],
        },
      ]),
    ]);
    renderAdmin(<ItemsPanel />);
    const cards = await screen.findByRole('list', { name: T('pages.menu') });
    expect(within(cards).getByText('شاي')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('group', { name: T('items.view') })).toBeNull();
  });

  it('expenses: cards with the total and a delete action', async () => {
    useAuthStore.setState({
      user: { id: ID(99), role: 'owner', nameAr: 'م', nameEn: 'O' } as Me,
      ready: true,
    });
    mockApi([
      (c) =>
        c.method === 'GET' && c.path.startsWith('/reports/meta')
          ? {
              json: {
                branches: [{ id: ID(3), code: 'B01', nameAr: 'فرع', nameEn: 'Branch' }],
                canSelectAll: true,
                lockedBranchId: null,
                today: '2026-11-20',
                timezone: 'Asia/Riyadh',
              },
            }
          : undefined,
      list(
        '/expenses',
        [
          {
            id: ID(7),
            branchId: ID(3),
            expenseDate: '2026-11-18',
            accountId: ID(8),
            account: { id: ID(8), code: '6100', nameAr: 'إيجار', nameEn: 'Rent' },
            description: 'إيجار المحل',
            total: 11500,
            vatAmount: 1500,
            netAmount: 10000,
            vatIncluded: true,
            paidFrom: 'bank',
            supplierName: null,
            supplierVatNumber: null,
            reference: null,
            createdBy: { id: ID(99), nameAr: 'م', nameEn: 'O' },
            createdAt: '2026-11-18T10:00:00.000Z',
            journalEntryId: null,
            version: 1,
          },
        ],
        { summary: { count: 1, total: 11500, vatAmount: 1500, netAmount: 10000 } },
      ),
      list('/accounts', []),
    ]);
    renderAdmin(<ExpensesPage />);
    const cards = await screen.findByRole('list', { name: T('expenses.title') });
    expect(screen.queryByRole('table')).toBeNull();
    const card = within(cards).getByText('إيجار المحل').closest('li')!;
    expect(card.textContent).toContain('115.00');
    expect(within(card).getByRole('button', { name: /حذف/ })).toBeInTheDocument();
  });
});

describe('phone shell: tab bar and More sheet per role', () => {
  const me = (role: Me['role']) =>
    useAuthStore.setState({
      user: {
        id: ID(90),
        tenantId: ID(91),
        branchId: null,
        role,
        nameAr: 'المالك',
        nameEn: 'Owner',
        email: 'o@x.sa',
        deviceId: null,
        amr: 'pwd',
        tenant: { id: ID(91), nameAr: 'مطعم', nameEn: 'Diner' },
      } as Me,
      ready: true,
    });
  const open = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nextProvider i18n={i18n}>
          <RouterProvider
            router={createMemoryRouter(
              [
                {
                  path: '*',
                  element: (
                    <>
                      <Routes>
                        <Route path="/admin" element={<AdminLayout />}>
                          <Route path="menu" element={<div>menu-page</div>} />
                        </Route>
                      </Routes>
                    </>
                  ),
                },
              ],
              { initialEntries: ['/admin/menu'] },
            )}
          />
        </I18nextProvider>
      </QueryClientProvider>,
    );

  it('owner: four tabs + More listing the other pages (grouped), account actions in the user menu', () => {
    me('owner');
    open();
    const bar = screen.getByTestId('app-tabbar');
    const labels = within(bar)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(labels).toEqual(
      ['dashboard', 'reports', 'expenses', 'tabMenu'].map((k) => T(`nav.${k}`)),
    );
    fireEvent.click(within(bar).getByRole('button', { name: T('shell.more') }));
    const sheet = screen.getByRole('dialog');
    for (const k of ['modifiers', 'stations', 'tables', 'staff', 'devices', 'settings'])
      expect(within(sheet).getByText(T(`nav.${k}`))).toBeInTheDocument();
    // language / logout moved out of the More sheet into the user menu (M15)
    expect(within(sheet).queryByRole('button', { name: T('common.logout') })).toBeNull();
    expect(within(sheet).getByTestId('more-group-operations')).toBeInTheDocument();
    expect(within(sheet).getByText(T('nav.groups.operations'))).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: T('common.close') }));
    fireEvent.click(screen.getByTestId('user-menu-trigger'));
    const menu = screen.getByTestId('user-menu');
    expect(within(menu).getByRole('button', { name: T('common.logout') })).toBeInTheDocument();
    expect(within(menu).getByText(T('common.language'))).toBeInTheDocument();
    // no sidebar on a phone
    expect(screen.queryByTestId('app-sidebar')).toBeNull();
  });

  it('manager: three tabs + More with only Help; account actions in the user menu', () => {
    me('manager');
    open();
    const bar = screen.getByTestId('app-tabbar');
    expect(within(bar).getAllByRole('link')).toHaveLength(3);
    expect(within(bar).queryByText(T('nav.menu'))).toBeNull();
    fireEvent.click(within(bar).getByRole('button', { name: T('shell.more') }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).queryByText(T('nav.settings'))).toBeNull();
    expect(within(sheet).getByText(T('nav.help'))).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: T('common.logout') })).toBeNull();
  });
});
