import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18n from '../i18n';
import { ShiftPage } from '../features/shifts/ShiftPage';
import { ShiftReportPage } from '../features/shifts/ShiftReportPage';
import { useAuthStore } from '../stores/auth-store';
import { ids } from './pos-fixtures';

const m = vi.hoisted(() => ({ reportArgs: [] as unknown[] }));
vi.mock('../db/repos', () => ({
  useOpenShift: () => ({
    id: 'shift-1',
    openedAt: '2026-11-20T09:00:00.000Z',
    openingFloat: 10000,
  }),
  useCashMovements: () => [],
  useLastClosedShift: () => null,
  useShiftReport: (id: string | null) => {
    m.reportArgs.push(id);
    return id ? null : undefined;
  },
}));
vi.mock('../print/ShiftReport', () => ({ ShiftReport: () => null }));
vi.mock('../features/pos/receipt/print', () => ({
  printReceipt: vi.fn(),
  useReceiptPrintStyle: () => undefined,
}));
vi.mock('../features/shifts/CashDialog', () => ({ CashDialog: () => null }));
vi.mock('../features/pos/ManagerPinDialog', () => ({
  ManagerPinDialog: ({
    open,
    context,
    onApproved,
  }: {
    open: boolean;
    context?: unknown;
    onApproved: (id: string) => void;
  }) =>
    open ? (
      <div role="dialog">
        <span>{context as string}</span>
        <button onClick={() => onApproved(ids.manager)}>approve</button>
      </div>
    ) : null,
}));

const T = (k: string) => i18n.t(k) as string;

function renderApp(start: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[start]}>
        <Routes>
          <Route path="/pos/shift" element={<ShiftPage />} />
          <Route path="/pos/shift/report/:shiftId" element={<ShiftReportPage />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

beforeEach(async () => {
  await act(() => i18n.changeLanguage('en'));
  m.reportArgs.length = 0;
  useAuthStore.setState({ user: null }); // drops remembered approvals
  useAuthStore.setState({ user: { id: ids.user, role: 'cashier', amr: 'pin' } as never });
});

describe('X report approval (P2-09)', () => {
  it('asks on the Shift page, then opens the report without a second prompt', () => {
    renderApp('/pos/shift');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.xReport') }));
    expect(screen.getByRole('dialog')).toHaveTextContent(T('shifts.xApproveContext'));
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('x-approval-gate')).toBeNull();
    expect(m.reportArgs.at(-1)).toBe('shift-1');
  });

  it('remembers the approval: re-entering the report does not ask again', () => {
    renderApp('/pos/shift');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.xReport') }));
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    // direct re-entry (no router state) in the same session
    renderApp('/pos/shift/report/shift-1?kind=x');
    expect(screen.queryAllByTestId('x-approval-gate')).toHaveLength(0);
  });

  it('forgets approvals when the user changes (lock / logout)', () => {
    renderApp('/pos/shift');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.xReport') }));
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    act(() => useAuthStore.setState({ user: null }));
    act(() =>
      useAuthStore.setState({ user: { id: ids.user, role: 'cashier', amr: 'pin' } as never }),
    );
    renderApp('/pos/shift/report/shift-1?kind=x');
    expect(screen.getByTestId('x-approval-gate')).toBeInTheDocument();
  });

  it('direct entry renders the report frame with a request button, not a blank overlay', () => {
    renderApp('/pos/shift/report/other-shift?kind=x');
    expect(screen.getByTestId('x-approval-gate')).toHaveTextContent(T('shifts.xNeedsApproval'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('shifts.requestApproval') }));
    fireEvent.click(screen.getByRole('button', { name: 'approve' }));
    expect(screen.queryByTestId('x-approval-gate')).toBeNull();
  });

  it('a manager skips the approval entirely', () => {
    useAuthStore.setState({ user: { id: ids.manager, role: 'manager', amr: 'pin' } as never });
    renderApp('/pos/shift');
    fireEvent.click(screen.getByRole('button', { name: T('shifts.xReport') }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
