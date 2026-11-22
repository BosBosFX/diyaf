import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import type { TFunction } from 'i18next';
import type { ProfitLossReport, VatReturnReport } from '@diyaf/shared';
import i18n from '../i18n';
import { DevicesPage } from '../features/admin/DevicesPage';
import { SettingsPage } from '../features/admin/SettingsPage';
import { buildReportModel } from '../features/reports/columns';
import { ReportDisplay } from '../features/reports/ReportDisplay';
import { ReportTable } from '../features/reports/ReportTable';
import { reportToCsv } from '../features/reports/csv';
import type { SettingsDto } from '../lib/types';
import { apiError, mockApi, renderAdmin } from './admin-helpers';

const ctx = () => ({ t: i18n.t as TFunction, lang: i18n.language, linkJournal: false });
const T = (k: string) => i18n.t(k);

function renderModel(model: ReturnType<typeof buildReportModel>) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <ReportTable model={model} />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const header = {
  from: '2026-11-01',
  to: '2026-11-20',
  branchId: null,
  branch: null,
  generatedAt: '2026-11-20T10:00:00.000Z',
  currency: 'SAR',
} as const;

afterEach(async () => {
  vi.unstubAllGlobals();
  await act(() => i18n.changeLanguage('ar'));
});
beforeEach(async () => {
  await act(() => i18n.changeLanguage('ar'));
});

describe('devices: demo history device (X5)', () => {
  const device = (over: object) => ({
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

  it.each(['ar', 'en'])('badges H01 as revoked demo history in %s', async (lang) => {
    await act(() => i18n.changeLanguage(lang));
    mockApi([
      (c) =>
        c.method === 'GET'
          ? {
              json: {
                items: c.path.startsWith('/devices')
                  ? [
                      device({ id: 'd1', code: 'P01' }),
                      device({
                        id: 'd2',
                        code: 'H01',
                        name: 'History',
                        revokedAt: '2026-11-01T00:00:00.000Z',
                      }),
                    ]
                  : [],
              },
            }
          : undefined,
    ]);
    renderAdmin(<DevicesPage />);
    const h01 = (await screen.findByText('H01')).closest('tr')!;
    expect(within(h01).getByText(T('devices.demoHistory'))).toBeInTheDocument();
    expect(within(h01).getByText(T('devices.revokedBadge'))).toBeInTheDocument();
    // a revoked device offers no revoke action
    expect(within(h01).queryByRole('button')).toBeNull();
    const p01 = screen.getByText('P01').closest('tr')!;
    expect(within(p01).queryByText(T('devices.demoHistory'))).toBeNull();
    expect(within(p01).getByRole('button')).toBeInTheDocument();
  });
});

describe('P&L and VAT wording for negative totals (P2-18)', () => {
  const pnl = (grossProfit: number, netProfit: number): ProfitLossReport =>
    ({
      header,
      revenue: [],
      netRevenue: 0,
      costOfSales: [{ accountId: 'a', code: '5000', nameAr: 'تكلفة', nameEn: 'COGS', amount: 500 }],
      totalCostOfSales: 500,
      grossProfit,
      operatingExpenses: [],
      totalOperatingExpenses: 0,
      otherExpenses: [],
      totalOtherExpenses: 0,
      netProfit,
    }) as unknown as ProfitLossReport;

  it('says net loss and gross loss (Arabic) with the magnitude in the danger colour', () => {
    const model = buildReportModel('profit-loss', pnl(-292227, -2406336), ctx());
    renderModel(model);
    expect(screen.getAllByText('صافي الخسارة').length).toBeGreaterThan(0);
    expect(screen.getAllByText('مجمل الخسارة').length).toBeGreaterThan(0);
    expect(screen.queryByText('صافي الربح')).toBeNull();
    expect(screen.queryByText('مجمل الربح')).toBeNull();
    const row = screen.getAllByText('صافي الخسارة')[1]!.closest('tr')!;
    expect(row.className).toContain('text-danger');
    expect(row.textContent).toContain('24,063.36');
    expect(row.textContent).not.toContain('-');
    // CSV keeps the plain signed number
    expect(reportToCsv(model, 'S')).toContain(',24063.36');
    expect(reportToCsv(model, 'S')).not.toContain('-24063.36');
  });

  it('says Net loss / Gross loss in English and keeps profit wording when positive', async () => {
    await act(() => i18n.changeLanguage('en'));
    const { unmount } = renderModel(buildReportModel('profit-loss', pnl(-100, -200), ctx()));
    expect(screen.getAllByText('Net loss').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Gross loss').length).toBeGreaterThan(0);
    unmount();
    renderModel(buildReportModel('profit-loss', pnl(500, 400), ctx()));
    expect(screen.getAllByText('Net profit').length).toBeGreaterThan(0);
    expect(screen.queryByText('Net loss')).toBeNull();
  });

  const vat = (netVatDue: number): VatReturnReport =>
    ({
      header,
      sales: { count: 1, amount: 1000, vat: 130 },
      creditNotes: { count: 0, amount: 0, vat: 0 },
      outputVat: { amount: 1000, vat: 130 },
      purchases: { count: 1, amount: 5000, vat: 652 },
      nonVatPurchases: { count: 0, amount: 0 },
      netVatDue,
    }) as unknown as VatReturnReport;

  it('shows a VAT credit as "in your favour", never as due or refundable', () => {
    renderModel(buildReportModel('vat-return', vat(-172964), ctx()));
    expect(screen.getByText('رصيد ضريبي دائن')).toBeInTheDocument();
    expect(screen.getByText('لصالحك')).toBeInTheDocument();
    expect(screen.queryByText(T('reports.vat.netVatDue'))).toBeNull();
    const row = screen.getByText('رصيد ضريبي دائن').closest('tr')!;
    expect(row.textContent).toContain('1,729.64');
    expect(row.textContent).not.toContain('-');
    const csv = reportToCsv(buildReportModel('vat-return', vat(-172964), ctx()), 'S');
    expect(csv).toContain('رصيد ضريبي دائن');
    expect(csv).toContain(',1729.64');
    expect(csv).not.toContain('-1729.64');
  });

  it('keeps "net VAT due" for a positive balance', async () => {
    await act(() => i18n.changeLanguage('en'));
    renderModel(buildReportModel('vat-return', vat(3000), ctx()));
    expect(screen.getAllByText('Net VAT due').length).toBeGreaterThan(0);
    expect(screen.queryByText('In your favour')).toBeNull();
  });

  it('renders other negative amounts in parentheses', () => {
    const model = buildReportModel(
      'vat-return',
      { ...vat(100), creditNotes: { count: 1, amount: 2000, vat: 261 } } as VatReturnReport,
      ctx(),
    );
    renderModel(model);
    const row = screen.getByText(/إشعارات دائنة/).closest('tr')!;
    expect(row.textContent).toMatch(/\(.*20\.00.*\)/);
  });
});

describe('settings save bar (P2-17)', () => {
  const settings: SettingsDto = {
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
    branch: {
      id: 'b1',
      code: 'B01',
      nameAr: 'الفرع',
      nameEn: 'Main',
      street: null,
      buildingNo: null,
      district: null,
      city: null,
      postalCode: null,
      additionalNo: null,
      phone: null,
      isActive: true,
      version: 2,
    },
  };
  const get = (c: { method: string; path: string }) =>
    c.method === 'GET' && c.path.startsWith('/settings') ? { json: settings } : undefined;

  it('is a full-width sticky bar that shows the unsaved hint only when dirty', async () => {
    mockApi([get]);
    renderAdmin(<SettingsPage />);
    const bar = await screen.findByTestId('save-bar');
    expect(bar.className).toContain('sticky');
    expect(bar.className).toContain('bottom-0');
    expect(within(bar).queryByText(T('settings.unsaved'))).toBeNull();
    expect(within(bar).getByRole('button', { name: T('common.save') })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(T('fields.nameEn')), { target: { value: 'Diyaf Co' } });
    expect(within(bar).getByText(T('settings.unsaved'))).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: T('common.save') })).toBeEnabled();
  });

  it('shows a save error inside the bar with a retry that saves again', async () => {
    let attempts = 0;
    mockApi([
      (c) => {
        if (c.method !== 'PATCH') return undefined;
        attempts += 1;
        return attempts === 1 ? apiError(500, 'INTERNAL') : { json: settings };
      },
      get,
    ]);
    renderAdmin(<SettingsPage />);
    const bar = await screen.findByTestId('save-bar');
    fireEvent.change(screen.getByLabelText(T('fields.nameEn')), { target: { value: 'Diyaf Co' } });
    fireEvent.click(within(bar).getByRole('button', { name: T('common.save') }));
    const retry = await within(bar).findByRole('button', { name: T('common.retry') });
    expect(within(bar).getByRole('alert')).toBeInTheDocument();
    fireEvent.click(retry);
    await vi.waitFor(() => expect(attempts).toBe(2));
  });

  it('uses Latin digits in the Arabic hints (P2-16)', async () => {
    mockApi([get]);
    renderAdmin(<SettingsPage />);
    expect(await screen.findByText('15 رقماً، يبدأ وينتهي بالرقم 3')).toBeInTheDocument();
    expect(screen.getByText('10 أرقام')).toBeInTheDocument();
  });
});

describe('trial balance banner (P2-19)', () => {
  const show = (balanced: boolean, credit: number) => {
    const model = buildReportModel(
      'trial-balance',
      {
        header,
        rows: [
          {
            accountId: 'a',
            code: '1010',
            nameAr: 'الصندوق',
            nameEn: 'Cash',
            type: 'asset',
            openingBalance: 0,
            debit: 1200,
            credit: 0,
            closingBalance: 1200,
            closingDebit: 1200,
            closingCredit: 0,
          },
        ],
        totals: { debit: 1200, credit, closingDebit: 1200, closingCredit: credit },
        balanced,
      } as never,
      ctx(),
    );
    return render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <ReportDisplay
            model={model}
            header={header}
            title="t"
            balance={{ balanced, debit: 1200, credit }}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );
  };

  it('is a full-width info alert with the totals when balanced', () => {
    show(true, 1200);
    const banner = screen.getByTestId('balance-banner');
    expect(banner.textContent).toContain('الميزان متوازن');
    expect(banner.textContent).toContain('12.00');
  });

  it('is a danger alert with the difference when not balanced', () => {
    show(false, 200);
    const banner = screen.getByTestId('balance-banner');
    expect(banner.textContent).toContain('غير متوازن');
    expect(banner.textContent).toContain('10.00');
  });
});
