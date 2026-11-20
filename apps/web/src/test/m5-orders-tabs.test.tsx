import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import i18n from '../i18n';
import { OrdersPage } from '../features/pos/OrdersPage';
import { useShiftOrderTabs } from '../features/pos/sales/data';
import { useDeviceStore } from '../stores/device-store';

const m = vi.hoisted(() => ({
  orders: [] as unknown[],
  docs: {} as Record<string, unknown[]>,
}));
vi.mock('../db/repos', () => ({
  salesRepo: {
    listShiftOrders: async () => m.orders,
    getInvoicesForOrder: async (id: string) => m.docs[id] ?? [],
    resumeOrder: vi.fn(),
  },
  floorRepo: { listAreas: async () => [], listTablesByArea: async () => [] },
  useOpenOrders: () => [],
  useOpenShift: () => ({ id: 'shift-1' }),
  useKitchenSummaries: () => ({}),
}));

const agg = (id: string, status: string, ticketNo: number, extra: object = {}) => ({
  order: {
    id,
    status,
    ticketNo,
    type: 'takeaway',
    tableId: null,
    total: 1150,
    createdAt: '2026-11-20T10:00:00.000Z',
    cancelledAt: null,
    cancelReason: null,
    version: 2,
    ...extra,
  },
  lines: [],
  payments: [],
});
const inv = (id: string, type: string, number: string, extra: object = {}) => ({
  id,
  type,
  invoiceNumber: number,
  total: 1150,
  issuedAt: '2026-11-20T10:05:00.000Z',
  counter: 1,
  creditReason: null,
  ...extra,
});

const T = (k: string) => i18n.t(k);

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

const view = (url = '/pos/orders') =>
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/pos/orders" element={<OrdersPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );

describe('/pos/orders Paid and Closed tabs (decision #121)', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    useDeviceStore.setState({ info: { id: 'd', code: 'P01', name: 'x', type: 'pos' } as never });
    m.orders = [
      agg('o1', 'paid', 3),
      agg('o2', 'cancelled', 2, {
        cancelReason: 'غير مطلوب',
        cancelledAt: '2026-11-20T10:10:00.000Z',
      }),
      agg('o3', 'refunded', 1),
      agg('o4', 'open', 4),
    ];
    m.docs = {
      o1: [inv('i1', 'simplified', 'P01-1')],
      o3: [
        inv('i3', 'simplified', 'P01-2'),
        inv('c3', 'credit_note', 'P01-3', { creditReason: 'خطأ في الطلب' }),
      ],
    };
  });

  it('hook: Paid = paid only; Closed = cancelled + refunded with their documents', async () => {
    const { result } = renderHook(() => useShiftOrderTabs('shift-1'));
    await waitFor(() => expect(result.current).toBeDefined());
    expect(result.current!.paid.map((r) => r.aggregate.order.id)).toEqual(['o1']);
    const closed = result.current!.closed;
    expect(closed.map((r) => r.aggregate.order.id)).toEqual(['o2', 'o3']);
    expect(closed[0]).toMatchObject({ invoice: null, creditNote: null });
    expect(closed[1]!.creditNote).toMatchObject({ id: 'c3' });
  });

  it('shows counts, defaults to Active and switches by ?tab=', async () => {
    view();
    const paidTab = await screen.findByRole('tab', { name: new RegExp(T('pos.orders.tab.paid')) });
    await waitFor(() => expect(paidTab).toHaveTextContent('1'));
    expect(
      screen.getByRole('tab', { name: new RegExp(T('pos.orders.tab.active')) }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(
      screen.getByRole('tab', { name: new RegExp(T('pos.orders.tab.closed')) }),
    ).toHaveTextContent('2');
    fireEvent.click(paidTab);
    expect(await screen.findAllByTestId('paid-row')).toHaveLength(1);
    expect(screen.getByText('P01-1')).toBeInTheDocument();
  });

  it('Closed rows show reasons; Refund jumps to /pos/sales?q=', async () => {
    view('/pos/orders?tab=closed');
    expect(await screen.findAllByTestId('closed-row')).toHaveLength(2);
    expect(screen.getByText(/غير مطلوب/)).toBeInTheDocument();
    expect(screen.getByText(/خطأ في الطلب/)).toBeInTheDocument();
  });

  it('Paid → Refund navigates with the invoice number', async () => {
    view('/pos/orders?tab=paid');
    fireEvent.click(await screen.findByRole('button', { name: T('pos.sales.refund') }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/pos/sales?q=P01-1');
  });

  it('works in English too', async () => {
    await act(() => i18n.changeLanguage('en'));
    view('/pos/orders?tab=closed');
    expect(await screen.findByRole('tab', { name: /Closed/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText(/Reason: غير مطلوب/)).toBeInTheDocument();
  });
});
