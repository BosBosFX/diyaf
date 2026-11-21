import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { mockBreakpoint } from './utils/viewport';
import i18n from '../i18n';
import { PayPage } from '../features/pos/pay/PayPage';
import { SalesPage } from '../features/pos/sales/SalesPage';
import { useAuthStore } from '../stores/auth-store';
import { ids } from './pos-fixtures';

const m = vi.hoisted(() => ({
  useOrder: vi.fn(),
  useOrderInvoices: vi.fn(),
  useOpenShift: vi.fn(),
  useShiftSales: vi.fn(),
  salesRepo: { settleOrder: vi.fn(), refundOrder: vi.fn() },
}));
vi.mock('../db/repos', () => ({
  useOrder: m.useOrder,
  useOrderInvoices: m.useOrderInvoices,
  useOpenShift: m.useOpenShift,
  salesRepo: m.salesRepo,
  SalesError: class extends Error {
    code = 'X';
  },
}));
vi.mock('../features/pos/sales/data', () => ({ useShiftSales: m.useShiftSales }));
// The PIN pad has its own tests; here it only reports an approval.
vi.mock('../features/pos/ManagerPinDialog', () => ({
  ManagerPinDialog: ({ open, onApproved }: { open: boolean; onApproved: (id: string) => void }) =>
    open ? (
      <button type="button" onClick={() => onApproved(ids.manager)}>
        approve-as-manager
      </button>
    ) : null,
}));

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

const aggregate = (over: Record<string, unknown> = {}) => ({
  order: { id: ids.order, status: 'open', version: 3, total: 3780, ...over },
  lines: [],
});

function renderPay() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[`/pos/pay/${ids.order}`]}>
        <Where />
        <Routes>
          <Route path="/pos/pay/:orderId" element={<PayPage />} />
          <Route path="/pos/receipt/:id" element={<div>RECEIPT</div>} />
          <Route path="*" element={<div>OTHER</div>} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const key = (k: string) => fireEvent.click(screen.getByRole('button', { name: k }));
const type = (s: string) => [...s].forEach(key);
const confirmBtn = () => screen.getByRole('button', { name: i18n.t('pos.pay.confirm') });

beforeEach(async () => {
  await act(() => i18n.changeLanguage('en'));
  vi.clearAllMocks();
  localStorage.clear();
  useAuthStore.setState({ user: { id: ids.user, role: 'cashier', amr: 'pin' } as never });
  m.useOrder.mockReturnValue(aggregate());
  m.useOrderInvoices.mockReturnValue([]);
  m.salesRepo.settleOrder.mockResolvedValue({ invoice: { id: 'inv-1' } });
});

describe('payment screen on a phone (M6.4b)', () => {
  it('puts Confirm payment in the sticky action bar, once', () => {
    const restore = mockBreakpoint('phone');
    try {
      renderPay();
      const bar = screen.getByTestId('pay-action-bar');
      expect(within(bar).getByRole('button', { name: i18n.t('pos.pay.confirm') })).toBeDisabled();
      expect(screen.getAllByRole('button', { name: i18n.t('pos.pay.confirm') })).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it('keeps Confirm in the side column (no bar) on desktop', () => {
    renderPay();
    expect(screen.queryByTestId('pay-action-bar')).toBeNull();
  });
});

describe('payment screen', () => {
  it('shows the total due and keeps Pay disabled until the order is covered', () => {
    renderPay();
    expect(screen.getByTestId('pay-due').textContent).toContain('37.80');
    expect(confirmBtn()).toBeDisabled();
    type('20');
    expect(screen.getByTestId('pay-remaining').textContent).toContain('17.80');
    expect(confirmBtn()).toBeDisabled();
  });

  it('shows the change big for cash over the total and settles with the tendered amount', async () => {
    renderPay();
    type('50'); // 50.00 tendered for 37.80
    expect(screen.getByTestId('pay-change').textContent).toContain('12.20');
    expect(screen.getByTestId('pay-remaining').textContent).toContain('0.00');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(screen.getByText('RECEIPT')).toBeInTheDocument());
    expect(m.salesRepo.settleOrder).toHaveBeenCalledWith({
      orderId: ids.order,
      expectedVersion: 3,
      tenders: [{ method: 'cash', amount: 5000 }],
      userId: ids.user,
    });
    expect(screen.getByTestId('where').textContent).toBe('/pos/receipt/inv-1?autoprint=1');
  });

  it('quick-tender buttons fill the cash amount (exact first)', () => {
    renderPay();
    const quick = screen.getAllByTestId('quick-tender');
    expect(quick[0]).toHaveTextContent(i18n.t('pos.pay.exact'));
    fireEvent.click(quick[0]!);
    expect(screen.getByTestId('pay-amount-cash').textContent).toContain('37.8');
    expect(confirmBtn()).toBeEnabled();
    expect(screen.getByTestId('pay-change').textContent).toContain('0.00');
  });

  it('splits cash + card: the card row is prefilled with the remainder and carries its reference', async () => {
    renderPay();
    type('20');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pos.pay.addCard') }));
    expect(screen.getByTestId('pay-amount-card').textContent).toContain('17.8');
    fireEvent.change(screen.getByLabelText(i18n.t('pos.pay.cardRef')), {
      target: { value: '4242' },
    });
    expect(confirmBtn()).toBeEnabled();
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(m.salesRepo.settleOrder).toHaveBeenCalled());
    expect(m.salesRepo.settleOrder.mock.calls[0]![0].tenders).toEqual([
      { method: 'cash', amount: 2000 },
      { method: 'card', amount: 1780, reference: '4242' },
    ]);
  });

  it('change comes only from cash: a split with cash over the rest shows change', () => {
    renderPay();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pos.pay.addCard') }));
    // card row is active with 37.80 prefilled: reduce it to 20 via backspaces, then add cash 50
    for (let i = 0; i < 5; i++)
      fireEvent.click(screen.getByRole('button', { name: i18n.t('ui.deleteDigit') }));
    type('20');
    // the untouched cash line was replaced by the card line, so cash is addable again
    expect(screen.queryByTestId('pay-row-cash')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pos.pay.addCash') }));
    type('50');
    expect(screen.getByTestId('pay-change').textContent).toContain('32.20');
  });

  it('X6: with no rows entered the card button pays the whole total', async () => {
    renderPay();
    fireEvent.click(screen.getByTestId('card-full'));
    expect(screen.queryByTestId('pay-row-cash')).toBeNull();
    expect(screen.getByTestId('pay-amount-card').textContent).toContain('37.80');
    expect(screen.getByTestId('pay-remaining').textContent).toContain('0.00');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(m.salesRepo.settleOrder).toHaveBeenCalled());
    expect(m.salesRepo.settleOrder.mock.calls[0]![0].tenders).toEqual([
      { method: 'card', amount: 3780, reference: '' },
    ]);
  });

  it('X6: cash already entered stays and the card takes only the remainder', async () => {
    renderPay();
    type('20');
    expect(screen.getByTestId('card-full').textContent).toContain('17.80');
    fireEvent.click(screen.getByTestId('card-full'));
    expect(screen.getByTestId('pay-amount-cash').textContent).toContain('20');
    expect(screen.getByTestId('pay-amount-card').textContent).toContain('17.80');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(m.salesRepo.settleOrder).toHaveBeenCalled());
    expect(m.salesRepo.settleOrder.mock.calls[0]![0].tenders).toEqual([
      { method: 'cash', amount: 2000 },
      { method: 'card', amount: 1780, reference: '' },
    ]);
  });

  it('X6: the card button is hidden when nothing remains', () => {
    renderPay();
    type('50');
    expect(screen.queryByTestId('card-full')).toBeNull();
  });

  it('rejects a card amount above what is due (shared validation) and blocks Pay', () => {
    renderPay();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pos.pay.addCard') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('ui.deleteDigit') })); // 37.8
    key('9'); // 37.89 > 37.80
    expect(screen.getByRole('alert').textContent).toContain(
      i18n.t('pos.pay.issues.card_exceeds_due'),
    );
    expect(confirmBtn()).toBeDisabled();
  });

  it('allows only one cash row', () => {
    renderPay();
    expect(screen.getByRole('button', { name: i18n.t('pos.pay.addCash') })).toBeDisabled();
  });

  it('does not offer payment for an order that is already paid', () => {
    m.useOrder.mockReturnValue(aggregate({ status: 'paid' }));
    m.useOrderInvoices.mockReturnValue([{ id: 'inv-9', type: 'simplified' }]);
    renderPay();
    expect(screen.getByText(i18n.t('pos.pay.notPayable'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('pos.pay.confirm') })).toBeNull();
  });

  it('keeps the screen and shows an error when settling fails', async () => {
    m.salesRepo.settleOrder.mockRejectedValue(
      Object.assign(new Error('x'), { code: 'STALE_ORDER' }),
    );
    renderPay();
    type('50');
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(m.salesRepo.settleOrder).toHaveBeenCalled());
    expect(screen.queryByText('RECEIPT')).toBeNull();
    await waitFor(() => expect(confirmBtn()).toBeEnabled());
  });
});

const sale = (n: number, refunded = false) => ({
  aggregate: {
    order: { id: `o${n}`, status: refunded ? 'refunded' : 'paid', version: 4 },
    lines: [],
  },
  invoice: {
    id: `inv${n}`,
    invoiceNumber: `P01-00000${n}`,
    total: 3780,
    issuedAt: '2026-11-19T10:00:00Z',
  },
  creditNote: refunded ? { id: `cn${n}`, invoiceNumber: `P01-00001${n}` } : null,
});

function renderSales() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={['/pos/sales']}>
        <Where />
        <Routes>
          <Route path="/pos/sales" element={<SalesPage />} />
          <Route path="*" element={<div>OTHER</div>} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('recent sales and refund', () => {
  beforeEach(() => {
    m.useOpenShift.mockReturnValue({ id: ids.shift });
    m.useShiftSales.mockReturnValue([sale(1), sale(2, true)]);
    m.salesRepo.refundOrder.mockResolvedValue({ creditNote: { id: 'cn1' } });
  });

  it('lists paid and refunded invoices and filters by invoice number', () => {
    renderSales();
    expect(screen.getAllByTestId('sale-row')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText(i18n.t('pos.sales.search')), {
      target: { value: '000002' },
    });
    const rows = screen.getAllByTestId('sale-row');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText(i18n.t('pos.sales.refunded'))).toBeInTheDocument();
    // a refunded sale can be reprinted but not refunded again
    expect(within(rows[0]!).queryByRole('button', { name: i18n.t('pos.sales.refund') })).toBeNull();
  });

  it('opens a receipt for reprint', () => {
    renderSales();
    fireEvent.click(
      within(screen.getAllByTestId('sale-row')[0]!).getByText(i18n.t('pos.sales.receipt')),
    );
    expect(screen.getByTestId('where').textContent).toBe('/pos/receipt/inv1?copy=1');
  });

  it('refund needs a reason and the manager approval before refundOrder runs', async () => {
    renderSales();
    const row = screen.getAllByTestId('sale-row')[0]!;
    fireEvent.click(within(row).getByRole('button', { name: i18n.t('pos.sales.refund') }));

    const next = screen.getByRole('button', { name: i18n.t('pos.sales.continue') });
    expect(next).toBeDisabled(); // no reason yet
    fireEvent.change(screen.getByLabelText(i18n.t('pos.sales.reason')), {
      target: { value: '  wrong order  ' },
    });
    fireEvent.click(next);

    expect(m.salesRepo.refundOrder).not.toHaveBeenCalled(); // waiting for the manager PIN
    fireEvent.click(screen.getByText('approve-as-manager'));

    await waitFor(() => expect(m.salesRepo.refundOrder).toHaveBeenCalledTimes(1));
    expect(m.salesRepo.refundOrder).toHaveBeenCalledWith({
      orderId: 'o1',
      expectedVersion: 4,
      reason: 'wrong order',
      approvedBy: ids.manager,
      userId: ids.user,
    });
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe('/pos/receipt/cn1?autoprint=1'),
    );
  });

  it('cancelling the approval never refunds', () => {
    renderSales();
    fireEvent.click(
      within(screen.getAllByTestId('sale-row')[0]!).getByRole('button', {
        name: i18n.t('pos.sales.refund'),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }));
    expect(m.salesRepo.refundOrder).not.toHaveBeenCalled();
  });
});
