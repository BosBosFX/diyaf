import { act, fireEvent, render, within, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18n from '../i18n';
import { ShiftClosePage } from '../features/shifts/ShiftClosePage';
import { CashDialog } from '../features/shifts/CashDialog';
import { ShiftReport } from '../print/ShiftReport';
import { useAuthStore } from '../stores/auth-store';
import { ids } from './pos-fixtures';

const m = vi.hoisted(() => ({
  active: 0,
  reveal: null as unknown,
  getCloseReveal: vi.fn(),
  previewClose: vi.fn(),
  closeShift: vi.fn(),
  addCashMovement: vi.fn(),
}));
vi.mock('../db/repos', () => ({
  shiftRepo: m,
  useActiveOrderCount: () => m.active,
  useCloseReveal: () => m.reveal,
  SalesError: class extends Error {
    constructor(
      public code: string,
      message?: string,
    ) {
      super(message ?? code);
    }
  },
}));
// The PIN pad itself is covered elsewhere: here a button stands in for "manager verified".
vi.mock('../features/pos/ManagerPinDialog', () => ({
  ManagerPinDialog: ({
    open,
    title,
    onApproved,
  }: {
    open: boolean;
    title?: string;
    onApproved: (id: string) => void;
  }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <button onClick={() => onApproved(ids.manager)}>approve</button>
      </div>
    ) : null,
}));

const T = (k: string, o: Record<string, unknown> = {}) => i18n.t(k, o) as string;

const type = (digits: string) =>
  [...digits].forEach((d) => fireEvent.click(screen.getByRole('button', { name: d })));

function renderClose() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={['/pos/shift/close']}>
        <Routes>
          <Route path="/pos/shift/close" element={<ShiftClosePage />} />
          <Route path="/pos/shift/report/:id" element={<div>REPORT</div>} />
          <Route path="/pos/orders" element={<div>ORDERS</div>} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

beforeEach(async () => {
  await act(() => i18n.changeLanguage('en'));
  vi.clearAllMocks();
  m.active = 0;
  m.reveal = null;
  useAuthStore.setState({ user: { id: ids.user, role: 'cashier', amr: 'pin' } as never });
});

describe('blind close', () => {
  it('shows no expected figure until the count is entered, then closes a balanced shift without a PIN', async () => {
    m.previewClose.mockResolvedValue({
      shiftId: ids.shift,
      expectedCash: 5000,
      countedCash: 5000,
      variance: 0,
      needsApproval: false,
    });
    m.closeShift.mockResolvedValue({ shift: { id: ids.shift } });
    renderClose();
    expect(screen.queryByText(T('shifts.close.expected'))).toBeNull();
    type('50');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.reveal') }));
    expect(await screen.findByText(T('shifts.close.expected'))).toBeInTheDocument();
    expect(m.previewClose).toHaveBeenCalledWith(5000);
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.confirm') }));
    await screen.findByText('REPORT');
    expect(m.closeShift).toHaveBeenCalledWith({
      countedCash: 5000,
      expectedCash: 5000,
      userId: ids.user,
      approvedBy: null,
    });
  });

  it('asks for the manager PIN when the variance is not zero', async () => {
    m.previewClose.mockResolvedValue({
      shiftId: ids.shift,
      expectedCash: 5000,
      countedCash: 4000,
      variance: -1000,
      needsApproval: true,
    });
    m.closeShift.mockResolvedValue({ shift: { id: ids.shift } });
    renderClose();
    type('40');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.reveal') }));
    await screen.findByTestId('variance');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.confirm') }));
    expect(m.closeShift).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    await screen.findByText('REPORT');
    expect(m.closeShift).toHaveBeenCalledWith(expect.objectContaining({ approvedBy: ids.manager }));
  });

  it('the reveal button lives in the sticky action bar', () => {
    renderClose();
    const bar = screen.getByTestId('close-action-bar');
    expect(within(bar).getByRole('button', { name: T('shifts.close.reveal') })).toBeDisabled();
  });

  it('recount needs the PIN and returns to a blank count', async () => {
    m.previewClose.mockResolvedValue({
      shiftId: ids.shift,
      expectedCash: 5000,
      countedCash: 4000,
      variance: -1000,
      needsApproval: true,
    });
    renderClose();
    type('40');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.reveal') }));
    await screen.findByTestId('variance');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.recount') }));
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(await screen.findByTestId('count-display')).toHaveTextContent('0');
    expect(screen.queryByText(T('shifts.close.expected'))).toBeNull();
    // The recount PIN is passed through to the close, with no second prompt.
    m.previewClose.mockResolvedValue({
      shiftId: ids.shift,
      expectedCash: 5000,
      countedCash: 5000,
      firstCount: 4000,
      recount: true,
      variance: 0,
      needsApproval: true,
    });
    m.closeShift.mockResolvedValue({ shift: { id: ids.shift } });
    type('50');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.reveal') }));
    await screen.findByTestId('variance');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.close.confirm') }));
    await screen.findByText('REPORT');
    expect(m.closeShift).toHaveBeenCalledWith(expect.objectContaining({ approvedBy: ids.manager }));
  });

  it('mounting with a persisted reveal shows the revealed state, never the count pad', () => {
    m.reveal = {
      shiftId: ids.shift,
      expectedCash: 5000,
      countedCash: 4000,
      firstCount: 4000,
      recount: false,
      variance: -1000,
      needsApproval: true,
    };
    renderClose();
    expect(screen.getByTestId('variance')).toBeInTheDocument();
    expect(screen.queryByTestId('count-display')).toBeNull();
  });

  it('blocks the close while orders are active and links to them', () => {
    m.active = 2;
    renderClose();
    expect(screen.getByText(T('shifts.close.blockedTitle'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: T('shifts.close.viewOrders') }));
    expect(screen.getByText('ORDERS')).toBeInTheDocument();
  });
});

describe('cash dialog', () => {
  it('cash in records without approval', async () => {
    m.addCashMovement.mockResolvedValue({});
    const onClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <CashDialog type="in" open onClose={onClose} />
      </I18nextProvider>,
    );
    type('25');
    fireEvent.change(screen.getByLabelText(T('shifts.reason')), {
      target: { value: 'float top-up' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('shifts.record') }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(m.addCashMovement).toHaveBeenCalledWith({
      type: 'in',
      amount: 2500,
      reason: 'float top-up',
      userId: ids.user,
      approvedBy: null,
    });
  });

  it('cash out needs the manager PIN and shows the drawer-cap error nicely', async () => {
    const err = Object.assign(new Error('x'), { code: 'CASH_OUT_EXCEEDS_DRAWER' });
    m.addCashMovement.mockRejectedValue(err);
    render(
      <I18nextProvider i18n={i18n}>
        <CashDialog type="out" open onClose={vi.fn()} />
      </I18nextProvider>,
    );
    type('900');
    fireEvent.change(screen.getByLabelText(T('shifts.reason')), { target: { value: 'supplier' } });
    fireEvent.click(screen.getByRole('button', { name: T('shifts.continue') }));
    expect(m.addCashMovement).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(await screen.findByText(T('pos.errors.CASH_OUT_EXCEEDS_DRAWER'))).toBeInTheDocument();
    expect(m.addCashMovement).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'out', amount: 90000, approvedBy: ids.manager }),
    );
  });
});

describe('ShiftReport 80mm', () => {
  const user = { id: ids.user, nameAr: 'سارة', nameEn: 'Sara' };
  const report = {
    kind: 'z',
    shiftId: ids.shift,
    branchId: ids.shift,
    deviceId: ids.shift,
    deviceCode: 'P01',
    businessDate: '2026-11-19',
    openedAt: '2026-11-19T08:00:00.000Z',
    openedBy: user,
    closedAt: '2026-11-19T16:00:00.000Z',
    closedBy: user,
    closeApprovedBy: null,
    generatedAt: '2026-11-19T16:00:00.000Z',
    currency: 'SAR',
    sales: { count: 1, gross: 11500, discounts: 0, total: 11500, vat: 1500, net: 10000 },
    refunds: { count: 0, total: 0, vat: 0, net: 0 },
    netSales: { total: 11500, vat: 1500, net: 10000 },
    orders: { paid: 1, cancelled: 0, cancelledTotal: 0, active: 0, averageTicket: 11500 },
    byOrderType: [
      { type: 'dine_in', count: 1, total: 11500 },
      { type: 'takeaway', count: 0, total: 0 },
      { type: 'delivery', count: 0, total: 0 },
    ],
    payments: [
      { method: 'cash', count: 1, amount: 11500, refundCount: 0, refunds: 0, net: 11500 },
      { method: 'card', count: 0, amount: 0, refundCount: 0, refunds: 0, net: 0 },
    ],
    cash: {
      openingFloat: 0,
      sales: 11500,
      refunds: 0,
      cashIn: 0,
      cashOut: 0,
      expected: 11500,
      counted: 11500,
      variance: 0,
      tendered: 11500,
      changeGiven: 0,
    },
    cashMovements: [],
    documents: { first: 'P01-1', last: 'P01-1', count: 1 },
    byCashier: [{ user, count: 1, total: 11500 }],
  } as never;

  it.each(['en', 'ar'])('prints in the UI language (%s)', async (lang) => {
    await act(() => i18n.changeLanguage(lang));
    render(
      <I18nextProvider i18n={i18n}>
        <ShiftReport report={report} />
      </I18nextProvider>,
    );
    expect(screen.getByText(T('shifts.report.z'))).toBeInTheDocument();
    expect(screen.getByText(T('shifts.print.expected'))).toBeInTheDocument();
    expect(screen.getAllByText(lang === 'ar' ? 'سارة' : 'Sara').length).toBeGreaterThan(0);
  });
});
