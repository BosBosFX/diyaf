import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, Route, RouterProvider, Routes, useLocation } from 'react-router';
import i18n from '../i18n';
import { AdminLayout } from '../components/layout/AdminLayout';
import { RequireOwnerAdmin } from '../app/guards';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { ExpensesPage } from '../features/expenses/ExpensesPage';
import { ReportPage } from '../features/reports/ReportPage';
import { ReportsListPage } from '../features/reports/ReportsListPage';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockApi } from './admin-helpers';

const ME: Me = {
  id: 'u1',
  tenantId: 't1',
  branchId: null,
  role: 'owner',
  nameAr: 'المالك',
  nameEn: 'Owner',
  email: 'o@x.sa',
  deviceId: null,
  amr: 'pwd',
  tenant: { id: 't1', nameAr: 'مطعم ضياف', nameEn: 'Diyaf Restaurant' },
};
const signIn = (role: Me['role']) => useAuthStore.setState({ user: { ...ME, role }, ready: true });

const B1 = '0190a000-0000-7000-8000-000000000001';
const B2 = '0190a000-0000-7000-8000-000000000002';
const branch = (id: string, code: string) => ({
  id,
  code,
  nameAr: `فرع ${code}`,
  nameEn: `Branch ${code}`,
});
const branchRow = (id: string, code: string) => ({
  ...branch(id, code),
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
const meta = (over: object = {}) => ({
  branches: [branch(B1, 'B01')],
  canSelectAll: true,
  lockedBranchId: null,
  today: '2026-11-19',
  timezone: 'Asia/Riyadh',
  ...over,
});
const header = (over: object = {}) => ({
  from: '2026-11-01',
  to: '2026-11-19',
  branchId: null,
  branch: null,
  generatedAt: '2026-11-19T10:00:00.000Z',
  currency: 'SAR',
  ...over,
});

function Loc() {
  const l = useLocation();
  return <div data-testid="loc">{l.pathname + l.search}</div>;
}

function renderAt(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider
          router={createMemoryRouter(
            [
              {
                path: '*',
                element: (
                  <>
                    <Loc />
                    <Routes>
                      <Route path="/admin" element={<AdminLayout />}>
                        <Route index element={<DashboardPage />} />
                        <Route path="reports" element={<ReportsListPage />} />
                        <Route path="reports/:report" element={<ReportPage />} />
                        <Route path="expenses" element={<ExpensesPage />} />
                        <Route element={<RequireOwnerAdmin />}>
                          <Route path="menu" element={<div>menu-page</div>} />
                        </Route>
                      </Route>
                    </Routes>
                  </>
                ),
              },
            ],
            { initialEntries: [path] },
          )}
        />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

const get = (prefix: string, json: unknown) => (c: { method: string; path: string }) =>
  c.method === 'GET' && c.path.startsWith(prefix) ? { json } : undefined;

beforeEach(async () => {
  await act(() => i18n.changeLanguage('ar'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('role access', () => {
  it('manager sees only dashboard, reports, expenses (and Help) in the nav', () => {
    signIn('manager');
    mockApi([get('/reports/meta', meta()), get('/dashboard', {})]);
    renderAt('/admin/reports');
    const nav = screen.getByRole('navigation');
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(labels).toEqual([
      i18n.t('nav.dashboard'),
      i18n.t('nav.reports'),
      i18n.t('nav.expenses'),
      i18n.t('nav.help'),
    ]);
  });

  it('owner sees the full nav', () => {
    signIn('owner');
    mockApi([]);
    renderAt('/admin/reports');
    expect(within(screen.getByRole('navigation')).getAllByRole('link')).toHaveLength(13);
  });

  it('manager list hides the three accounting reports', () => {
    signIn('manager');
    mockApi([]);
    renderAt('/admin/reports');
    const hrefs = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((h) => h?.startsWith('/admin/reports/'));
    expect(hrefs).toHaveLength(5);
    expect(hrefs).not.toContain('/admin/reports/journal');
    expect(hrefs).not.toContain('/admin/reports/trial-balance');
    expect(hrefs).not.toContain('/admin/reports/profit-loss');
  });

  it.each(['journal', 'trial-balance', 'profit-loss', 'nonsense'])(
    'manager is redirected from /admin/reports/%s to the list',
    async (kind) => {
      signIn('manager');
      const calls = mockApi([]);
      renderAt(`/admin/reports/${kind}`);
      await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/admin/reports'));
      expect(calls.some((c) => c.path.startsWith('/reports/'))).toBe(false);
    },
  );

  it('manager is redirected from owner/admin pages to /admin', async () => {
    signIn('manager');
    mockApi([]);
    renderAt('/admin/menu');
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/admin'));
    expect(screen.queryByText('menu-page')).toBeNull();
  });
});

describe('dashboard', () => {
  it('renders KPIs, top items and a 7-bar trend', async () => {
    signIn('owner');
    const trend = Array.from({ length: 7 }, (_, i) => ({
      businessDate: `2026-11-${String(13 + i).padStart(2, '0')}`,
      netSales: i * 1000,
      orders: i,
    }));
    mockApi([
      get('/reports/meta', meta()),
      get('/dashboard/summary', {
        businessDate: '2026-11-19',
        branchId: null,
        branch: null,
        generatedAt: '2026-11-19T10:00:00.000Z',
        currency: 'SAR',
        today: {
          sales: 600000,
          refunds: 0,
          netSales: 600000,
          orders: 12,
          averageTicket: 50000,
          vat: 78260,
        },
        yesterday: { netSales: 500000, orders: 10 },
        topItems: [{ itemId: B1, nameAr: 'شاورما', nameEn: 'Shawarma', qty: 9, total: 90000 }],
        trend,
        openShifts: 2,
      }),
    ]);
    renderAt('/admin');
    expect(await screen.findByText(i18n.t('dashboard.todaySales'))).toBeInTheDocument();
    expect(screen.getByText('شاورما')).toBeInTheDocument();
    expect(within(screen.getByTestId('trend')).getAllByRole('img')).toHaveLength(7);
    // the single-branch UI shows no branch filter
    expect(screen.queryByLabelText(i18n.t('reports.branch'))).toBeNull();
  });
});

describe('report page', () => {
  const vat = {
    header: header(),
    sales: { count: 3, amount: 34500, vat: 4500 },
    creditNotes: { count: 0, amount: 0, vat: 0 },
    outputVat: { amount: 34500, vat: 4500 },
    purchases: { count: 1, amount: 11500, vat: 1500 },
    nonVatPurchases: { count: 0, amount: 0 },
    netVatDue: 3000,
  };

  it('defaults the range to the month so far and queries the API', async () => {
    signIn('owner');
    const calls = mockApi([get('/reports/meta', meta()), get('/reports/vat-return', vat)]);
    renderAt('/admin/reports/vat-return');
    expect((await screen.findAllByText(i18n.t('reports.vat.netVatDue'))).length).toBeGreaterThan(0);
    const call = calls.find((c) => c.path.startsWith('/reports/vat-return'));
    expect(call?.path).toBe('/reports/vat-return?from=2026-11-01&to=2026-11-19');
    // 2026-11-01..2026-11-19 is the "this month" preset on 2026-11-19
    expect(screen.getByRole('button', { name: i18n.t('ui.range.thisMonth') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: i18n.t('reports.exportCsv') })).toBeEnabled();
  });

  it('rejects a range longer than 366 days without calling the API', async () => {
    signIn('owner');
    const calls = mockApi([get('/reports/meta', meta()), get('/reports/vat-return', vat)]);
    renderAt('/admin/reports/vat-return?from=2024-01-01&to=2026-11-19');
    expect(await screen.findByText(i18n.t('reports.errors.range_too_long'))).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/reports/vat-return'))).toBe(false);
  });

  it('shows the empty state when nothing happened', async () => {
    signIn('owner');
    mockApi([
      get('/reports/meta', meta()),
      get('/reports/vat-return', {
        ...vat,
        sales: { count: 0, amount: 0, vat: 0 },
        outputVat: { amount: 0, vat: 0 },
        purchases: { count: 0, amount: 0, vat: 0 },
        netVatDue: 0,
      }),
    ]);
    renderAt('/admin/reports/vat-return');
    expect(await screen.findByText(i18n.t('reports.emptyTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('reports.exportCsv') })).toBeDisabled();
  });

  it('shows a translated error with retry', async () => {
    signIn('owner');
    mockApi([
      get('/reports/meta', meta()),
      (c) =>
        c.path.startsWith('/reports/vat-return')
          ? {
              status: 403,
              json: {
                error: { code: 'FORBIDDEN', message: 'x', details: { reason: 'branch_scope' } },
              },
            }
          : undefined,
    ]);
    renderAt('/admin/reports/vat-return');
    expect(
      await screen.findByText(i18n.t('adminErrors.forbidden.branch_scope')),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('common.retry') })).toBeInTheDocument();
  });

  it('trial balance rows link to the journal for the account (owner)', async () => {
    signIn('owner');
    const row = {
      accountId: B2,
      code: '1010',
      nameAr: 'الصندوق',
      nameEn: 'Cash',
      type: 'asset',
      openingBalance: 0,
      debit: 1000,
      credit: 0,
      closingBalance: 1000,
      closingDebit: 1000,
      closingCredit: 0,
    };
    mockApi([
      get('/reports/meta', meta()),
      get('/reports/trial-balance', {
        header: header(),
        rows: [row],
        totals: { debit: 1000, credit: 1000, closingDebit: 1000, closingCredit: 1000 },
        balanced: true,
      }),
    ]);
    renderAt('/admin/reports/trial-balance');
    const link = await screen.findByRole('link', { name: '1010' });
    expect(link.getAttribute('href')).toBe(
      `/admin/reports/journal?from=2026-11-01&to=2026-11-19&accountId=${B2}`,
    );
    expect(screen.getAllByText(i18n.t('reports.balanced')).length).toBeGreaterThan(0);
  });

  it('a branch-bound actor sees a branch chip (no filter) and the request carries no branchId', async () => {
    useAuthStore.setState({ user: { ...ME, role: 'manager', branchId: B2 }, ready: true });
    const calls = mockApi([
      get('/branches', { items: [branchRow(B2, 'B02')] }),
      get('/reports/meta', meta({ branches: [branch(B2, 'B02')], lockedBranchId: B2 })),
      get('/reports/vat-return', vat),
    ]);
    renderAt('/admin/reports/vat-return');
    expect(await screen.findByTestId('branch-chip')).toHaveTextContent('فرع B02');
    expect(screen.queryByLabelText(i18n.t('reports.branch'))).toBeNull();
    await waitFor(() =>
      expect(calls.some((c) => c.path.startsWith('/reports/vat-return'))).toBe(true),
    );
    expect(calls.find((c) => c.path.startsWith('/reports/vat-return'))!.path).not.toContain(
      'branchId',
    );
  });
});

describe('expenses', () => {
  const cat = {
    id: B2,
    code: '5210',
    nameAr: 'إيجار',
    nameEn: 'Rent',
    type: 'expense',
    parentId: null,
    isPostable: true,
    systemKey: null,
    isActive: true,
    isExpenseCategory: true,
  };
  const expense = {
    id: B1,
    branchId: B1,
    expenseDate: '2026-11-18',
    accountId: B2,
    account: { id: B2, code: '5210', nameAr: 'إيجار', nameEn: 'Rent' },
    description: 'إيجار نوفمبر',
    total: 11500,
    vatAmount: 1500,
    netAmount: 10000,
    vatIncluded: true,
    paidFrom: 'bank',
    supplierName: null,
    supplierVatNumber: null,
    reference: null,
    createdBy: { id: B1, nameAr: 'المالك', nameEn: 'Owner' },
    createdAt: '2026-11-18T09:00:00.000Z',
    journalEntryId: null,
    version: 1,
  };
  const base = [
    get('/reports/meta', meta()),
    get('/accounts', { items: [cat] }),
    (c: { method: string; path: string }) =>
      c.method === 'GET' && c.path.startsWith('/expenses')
        ? {
            json: {
              items: [expense],
              nextCursor: null,
              summary: { count: 1, total: 11500, vatAmount: 1500, netAmount: 10000 },
            },
          }
        : undefined,
  ];

  it('lists expenses with the summary', async () => {
    signIn('owner');
    mockApi(base);
    renderAt('/admin/expenses');
    expect(await screen.findByText('إيجار نوفمبر')).toBeInTheDocument();
    expect(screen.getByTestId('expense-summary')).toBeInTheDocument();
  });

  it('previews VAT live and posts the receipt total (no client VAT)', async () => {
    signIn('owner');
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path === '/expenses' ? { status: 201, json: expense } : undefined,
      ...base,
    ]);
    renderAt('/admin/expenses');
    const newBtn = await screen.findByRole('button', { name: i18n.t('expenses.new') });
    await waitFor(() => expect(newBtn).toBeEnabled());
    fireEvent.click(newBtn);
    fireEvent.change(await screen.findByLabelText(i18n.t('expenses.total')), {
      target: { value: '115' },
    });
    const preview = screen.getByTestId('vat-preview');
    // 115.00 incl. VAT -> net 100.00, VAT 15.00
    expect(preview.textContent).toContain('100.00');
    expect(preview.textContent).toContain('15.00');
    fireEvent.click(screen.getByRole('switch', { name: i18n.t('expenses.vatIncluded') }));
    // VAT off: the whole receipt total is net, VAT is zero
    expect(screen.getByTestId('vat-preview').textContent).toContain('0.00');
    expect(screen.getByTestId('vat-preview').textContent).not.toContain('100.00');

    fireEvent.click(screen.getByRole('switch', { name: i18n.t('expenses.vatIncluded') }));
    await within(screen.getByRole('dialog')).findByRole('option', { name: 'إيجار' });
    fireEvent.change(
      within(screen.getByRole('dialog')).getByLabelText(i18n.t('expenses.category')),
      { target: { value: B2 } },
    );
    fireEvent.change(screen.getByLabelText(i18n.t('expenses.description')), {
      target: { value: 'إيجار' },
    });
    fireEvent.change(screen.getByLabelText(i18n.t('expenses.supplierVat')), {
      target: { value: '123' },
    });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
    expect(await screen.findByText(i18n.t('validation.vat'))).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText(i18n.t('expenses.supplierVat')), {
      target: { value: '310000000000003' },
    });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({
      accountId: B2,
      total: 11500,
      vatIncluded: true,
      paidFrom: 'cash',
      expenseDate: '2026-11-19',
      supplierVatNumber: '310000000000003',
    });
    expect(post.body).not.toHaveProperty('vatAmount');
    expect(post.body).not.toHaveProperty('netAmount');
  });

  it('confirms deletion with the reversal explanation', async () => {
    signIn('owner');
    const calls = mockApi([(c) => (c.method === 'DELETE' ? { status: 204 } : undefined), ...base]);
    renderAt('/admin/expenses');
    fireEvent.click(
      await screen.findByRole('button', { name: new RegExp(i18n.t('common.delete')) }),
    );
    expect(await screen.findByText(i18n.t('expenses.deleteBody'))).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('common.delete') }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.path === `/expenses/${B1}`)).toBe(true),
    );
  });
});
