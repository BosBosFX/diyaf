import type * as SharedModule from '@diyaf/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18n from '../i18n';
import { formatMoneyText } from '../lib/format';

/** Plain-text amount without the bidi isolates (what the rendered DOM text reads). */
const plain = (h: number, lang: string) => formatMoneyText(h, lang).replace(/[\u2066\u2069]/g, '');
import { useAuthStore } from '../stores/auth-store';
import { useCartStore } from '../features/pos/cart/cart-store';
import { SellPage } from '../features/pos/SellPage';
import { ids, line } from './pos-fixtures';
import { mockBreakpoint } from './utils/viewport';

const m = vi.hoisted(() => ({
  salesRepo: {
    getOrder: vi.fn(),
    saveOrder: vi.fn(),
    sendToKitchen: vi.fn(),
    holdOrder: vi.fn(),
    billOrder: vi.fn(),
    resumeOrder: vi.fn(),
    reopenOrder: vi.fn(),
    cancelOrder: vi.fn(),
    listApprovers: vi.fn(),
    verifyApproverPin: vi.fn(),
  },
  catalogRepo: {
    listCategories: vi.fn(),
    listItems: vi.fn(),
    listItemsByCategory: vi.fn(),
    modifierGroupsForItem: vi.fn(),
    getItem: vi.fn(async () => undefined),
  },
  floorRepo: { listAreas: vi.fn(), listTablesByArea: vi.fn() },
  settingsRepo: { getTenant: vi.fn() },
  useNextTicketNo: vi.fn(),
  useOrderKitchenSummary: vi.fn(() => null),
  useKitchenSummaries: vi.fn(() => ({})),
  useTableOccupancy: vi.fn(),
}));

const idle = vi.hoisted(() => ({
  register: vi.fn((_fn: () => Promise<string | void>) => vi.fn()),
}));
vi.mock('../features/auth/pin-session', () => ({ registerBeforeIdleLock: idle.register }));

vi.mock('../db/repos', () => ({
  ...m,
  staffRepo: {},
  SalesError: class extends Error {},
}));

const shared = vi.hoisted(() => ({
  computeOrderTotals: vi.fn(),
  requiresManagerApproval: vi.fn(),
}));
vi.mock('@diyaf/shared', async (orig) => {
  const actual = await orig<typeof SharedModule>();
  return {
    ...actual,
    computeOrderTotals: shared.computeOrderTotals,
    requiresManagerApproval: shared.requiresManagerApproval,
    orderDiscountBase: () => 0,
    nextLineNo: (ls: unknown[]) => ls.length + 1,
    formatTicketLabel: (c: string, n: number) => `${c}-${n}`,
    defaultModifierSelection: () => [],
    modifierSelectionIssues: (
      groups: { id: string; minSelect: number; modifiers: { id: string }[] }[],
      sel: string[],
    ) =>
      groups
        .filter((g) => sel.filter((s) => g.modifiers.some((x) => x.id === s)).length < g.minSelect)
        .map((g) => ({ groupId: g.id, code: 'below_min' })),
    buildOrderLineDraft: (i: {
      id: string;
      lineNo: number;
      item: { id: string; nameAr: string; nameEn: string; price: number };
      qty: number;
      note: string | null;
      selectedModifierIds: string[];
    }) => ({
      id: i.id,
      lineNo: i.lineNo,
      itemId: i.item.id,
      nameAr: i.item.nameAr,
      nameEn: i.item.nameEn,
      stationId: null,
      qty: i.qty,
      unitPrice: i.item.price,
      discountType: null,
      discountValue: null,
      discountReason: null,
      vatRateBp: 1500,
      note: i.note,
      kitchenStatus: 'pending',
      sentAt: null,
      preparingAt: null,
      readyAt: null,
      createdAt: '2026-11-19T10:00:00.000Z',
      modifiers: i.selectedModifierIds.map((id) => ({ id, nameAr: 'م', nameEn: 'm' })),
    }),
  };
});

const T = (k: string, o: Record<string, unknown> = {}) => i18n.t(k, o) as string;

const item = {
  id: ids.item,
  categoryId: 'c1',
  nameAr: 'برجر',
  nameEn: 'Burger',
  price: 2500,
  vatRateBp: 1500,
  imageUrl: null,
  stationId: null,
  isActive: true,
};
const group = {
  id: 'g1',
  nameAr: 'الحجم',
  nameEn: 'Size',
  selection: 'single',
  minSelect: 1,
  maxSelect: 1,
  linkSortOrder: 0,
  modifiers: [
    { id: 'm1', groupId: 'g1', nameAr: 'كبير', nameEn: 'Large', priceDelta: 300, isActive: true },
    { id: 'm2', groupId: 'g1', nameAr: 'صغير', nameEn: 'Small', priceDelta: 0, isActive: true },
  ],
};
const manager = { id: ids.manager, nameAr: 'المدير', nameEn: 'Manager', role: 'manager' };

const totalsFor =
  (total: number, discountTotal = 0) =>
  (_h: unknown, ls: unknown[]) => ({
    lines: ls.map(() => ({ gross: total, lineDiscount: 0, total })),
    grossTotal: total + discountTotal,
    discountTotal,
    vatTotal: 1234,
    total,
  });

function renderSell(path = '/pos') {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/pos" element={<SellPage />} />
          <Route path="/pos/order/:orderId" element={<SellPage />} />
          <Route path="/pos/pay/:orderId" element={<div>PAY</div>} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>,
  );
}

/** A persisted-looking cart (what loadOrder produces) so the page skips the fetch. */
function seedCart(over: Partial<ReturnType<typeof useCartStore.getState>> = {}) {
  useCartStore.setState({
    orderId: ids.order,
    expectedVersion: null,
    status: null,
    ticketNo: null,
    sentAt: null,
    dirty: true,
    lines: [line()],
    ...over,
    header: {
      type: 'takeaway',
      tableId: null,
      guests: null,
      customerName: null,
      customerPhone: null,
      note: null,
      discountType: null,
      discountValue: null,
      discountReason: null,
      discountApprovedBy: null,
      ...(over.header ?? {}),
    },
  });
}

const result = (over = {}) => ({
  order: { id: ids.order, version: 1, status: 'open', ...over },
  lines: [],
});

/** A page whose init effect keeps the seeded cart: persisted orders at /pos/order/:id. */
const openSeeded = async (over: Parameters<typeof seedCart>[0] = {}) => {
  seedCart({ expectedVersion: 1, status: 'open', ...over });
  renderSell(`/pos/order/${ids.order}`);
  await screen.findByTestId('total');
};

async function approveWithPin() {
  const dialogs = await screen.findAllByRole('dialog');
  const d = within(dialogs[dialogs.length - 1]!);
  fireEvent.click(await d.findByText(manager.nameAr));
  for (const k of ['1', '2', '3', '4']) fireEvent.click(d.getByRole('button', { name: k }));
  fireEvent.click(d.getByRole('button', { name: T('pos.approval.approve') }));
}

describe('Sell screen', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    localStorage.clear();
    vi.clearAllMocks();
    useCartStore.getState().reset();
    useAuthStore.setState({
      user: {
        id: ids.user,
        nameAr: 'كاشير',
        nameEn: 'Cashier',
        role: 'cashier',
        amr: 'pin',
      } as never,
    });
    m.catalogRepo.listCategories.mockResolvedValue([
      { id: 'c1', nameAr: 'الوجبات', nameEn: 'Meals', isActive: true },
    ]);
    m.catalogRepo.listItems.mockResolvedValue([item]);
    m.catalogRepo.listItemsByCategory.mockResolvedValue([item]);
    m.catalogRepo.modifierGroupsForItem.mockResolvedValue([]);
    m.settingsRepo.getTenant.mockResolvedValue({ id: 't', discountApprovalBp: 1000 });
    m.floorRepo.listAreas.mockResolvedValue([]);
    m.floorRepo.listTablesByArea.mockResolvedValue([]);
    m.salesRepo.listApprovers.mockResolvedValue([manager]);
    m.salesRepo.verifyApproverPin.mockResolvedValue(true);
    m.useNextTicketNo.mockReturnValue(7);
    m.useTableOccupancy.mockReturnValue({});
    shared.computeOrderTotals.mockImplementation(totalsFor(12345));
    shared.requiresManagerApproval.mockReturnValue(false);
  });
  afterEach(() => useCartStore.getState().reset());

  it('blocks adding an item with required modifiers until the selection is valid', async () => {
    m.catalogRepo.modifierGroupsForItem.mockResolvedValue([group]);
    renderSell();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(item.nameAr) }));

    const add = await screen.findByRole('button', {
      name: new RegExp('^' + T('pos.modifiers.add')),
    });
    expect(add).toBeDisabled();
    expect(useCartStore.getState().lines).toHaveLength(0);

    fireEvent.click(screen.getByRole('radio', { name: /كبير/ }));
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(1));
    expect(useCartStore.getState().lines[0]!.modifiers.map((x) => x.id)).toEqual(['m1']);
  });

  it('adds an item without modifiers straight to the cart and bumps qty on a second tap', async () => {
    renderSell();
    const tile = await screen.findByRole('button', { name: new RegExp(item.nameAr) });
    fireEvent.click(tile);
    await waitFor(() => expect(screen.getAllByTestId('cart-line')).toHaveLength(1));
    fireEvent.click(tile);
    await waitFor(() => expect(useCartStore.getState().lines[0]!.qty).toBe(2));
  });

  it('shows the totals returned by the shared function', async () => {
    await openSeeded();
    expect(screen.getByTestId('total').textContent).toBe(plain(12345, 'ar'));
    expect(shared.computeOrderTotals).toHaveBeenCalled();
  });

  it('opens the manager PIN dialog for a discount over the threshold and passes approvedBy', async () => {
    shared.requiresManagerApproval.mockReturnValue(true);
    shared.computeOrderTotals.mockImplementation(totalsFor(9000, 3000));
    m.salesRepo.sendToKitchen.mockResolvedValue(result());
    await openSeeded({
      header: { discountType: 'percent', discountValue: 3000, discountReason: 'vip' } as never,
    });

    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.send') }));
    expect(await screen.findByText(T('pos.approval.enterPin'))).toBeInTheDocument();
    expect(m.salesRepo.sendToKitchen).not.toHaveBeenCalled();

    await approveWithPin();
    await waitFor(() => expect(m.salesRepo.sendToKitchen).toHaveBeenCalledTimes(1));
    expect(m.salesRepo.verifyApproverPin).toHaveBeenCalledWith(ids.manager, '1234');
    expect(m.salesRepo.sendToKitchen.mock.calls[0]![0].header.discountApprovedBy).toBe(ids.manager);
  });

  it('does not send when the PIN is wrong', async () => {
    shared.requiresManagerApproval.mockReturnValue(true);
    m.salesRepo.verifyApproverPin.mockResolvedValue(false);
    await openSeeded();
    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.send') }));
    await approveWithPin();
    await waitFor(() => expect(m.salesRepo.verifyApproverPin).toHaveBeenCalled());
    expect(m.salesRepo.sendToKitchen).not.toHaveBeenCalled();
  });

  it('requires manager approval to cancel an order that was sent to the kitchen', async () => {
    m.salesRepo.cancelOrder.mockResolvedValue(result({ status: 'cancelled' }));
    await openSeeded({
      sentAt: '2026-11-19T10:05:00.000Z',
      lines: [line({ kitchenStatus: 'new', sentAt: '2026-11-19T10:05:00.000Z' })],
    });

    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.cancel') }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(T('pos.cancel.reason')), {
      target: { value: 'guest left' },
    });
    fireEvent.click(dialog.getByRole('button', { name: T('pos.cancel.confirm') }));

    expect(m.salesRepo.cancelOrder).not.toHaveBeenCalled();
    await approveWithPin();
    await waitFor(() => expect(m.salesRepo.cancelOrder).toHaveBeenCalledTimes(1));
    expect(m.salesRepo.cancelOrder.mock.calls[0]![0]).toMatchObject({
      orderId: ids.order,
      expectedVersion: 1,
      reason: 'guest left',
      approvedBy: ids.manager,
      userId: ids.user,
    });
  });

  it('cancels an unsent order without a PIN', async () => {
    m.salesRepo.cancelOrder.mockResolvedValue(result({ status: 'cancelled' }));
    await openSeeded();
    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.cancel') }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(T('pos.cancel.reason')), {
      target: { value: 'mistake' },
    });
    fireEvent.click(dialog.getByRole('button', { name: T('pos.cancel.confirm') }));
    await waitFor(() => expect(m.salesRepo.cancelOrder).toHaveBeenCalledTimes(1));
    expect(m.salesRepo.cancelOrder.mock.calls[0]![0].approvedBy).toBeNull();
  });

  it('requires a table for dine-in', async () => {
    await openSeeded({ header: { type: 'dine_in' } as never });
    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.send') }));
    expect(m.salesRepo.sendToKitchen).not.toHaveBeenCalled();
    expect(await screen.findByRole('dialog', { name: T('pos.tables.pick') })).toBeInTheDocument();
    expect(screen.getAllByText(T('pos.errors.TABLE_REQUIRED')).length).toBeGreaterThan(0);
  });

  it('validates the delivery customer name and Saudi mobile number', async () => {
    m.salesRepo.sendToKitchen.mockResolvedValue(result());
    await openSeeded({ header: { type: 'delivery' } as never });

    fireEvent.change(screen.getByLabelText(T('pos.customer.name')), { target: { value: 'Sara' } });
    fireEvent.change(screen.getByLabelText(T('pos.customer.phone')), {
      target: { value: '12345' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.send') }));
    expect(await screen.findByText(T('pos.customer.phoneInvalid'))).toBeInTheDocument();
    expect(m.salesRepo.sendToKitchen).not.toHaveBeenCalled();

    // Arabic-Indic digits are accepted and stored as Latin.
    fireEvent.change(screen.getByLabelText(T('pos.customer.phone')), {
      target: { value: '٠٥٠١٢٣٤٥٦٧' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.send') }));
    await waitFor(() => expect(m.salesRepo.sendToKitchen).toHaveBeenCalledTimes(1));
    expect(m.salesRepo.sendToKitchen.mock.calls[0]![0].header).toMatchObject({
      type: 'delivery',
      customerName: 'Sara',
      customerPhone: '0501234567',
    });
  });

  it('never loses a draft: a failed auto-save keeps the cart and shows it again on return', async () => {
    m.salesRepo.saveOrder.mockRejectedValue(
      Object.assign(new Error('x'), { code: 'APPROVAL_REQUIRED' }),
    );
    seedCart({ expectedVersion: null, status: null });
    const first = renderSell('/pos');
    await waitFor(() => expect(m.salesRepo.saveOrder).toHaveBeenCalled());
    expect(await screen.findAllByTestId('cart-line')).toHaveLength(1);
    expect(useCartStore.getState().lines).toHaveLength(1);

    // Leave the screen (unmount flush fails too), then come back: the line is still there.
    first.unmount();
    await waitFor(() => expect(m.salesRepo.saveOrder.mock.calls.length).toBeGreaterThan(1));
    expect(useCartStore.getState().lines).toHaveLength(1);
    renderSell('/pos');
    expect(await screen.findAllByTestId('cart-line')).toHaveLength(1);
    expect(useCartStore.getState().orderId).toBe(ids.order);
  });

  it('clears the cart after a successful auto-save', async () => {
    m.salesRepo.saveOrder.mockResolvedValue(result());
    seedCart({ expectedVersion: null, status: null });
    renderSell('/pos');
    await waitFor(() => expect(m.salesRepo.saveOrder).toHaveBeenCalled());
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(0));
  });

  it('P2-05: Pay is the primary action for takeaway; Send leads for dine-in with unsent lines', async () => {
    await openSeeded();
    const pay = screen.getByRole('button', { name: new RegExp('^' + T('pos.cart.pay')) });
    expect(pay.className).toContain('bg-primary');
    expect(screen.getByRole('button', { name: T('pos.cart.send') }).className).not.toContain(
      'bg-primary ',
    );
    useCartStore.getState().setType('dine_in');
    const send = await screen.findByRole('button', { name: T('pos.cart.send') });
    await waitFor(() => expect(send.className).toContain('bg-primary'));
    // R2: the amount shows on the primary Pay button only
    expect(screen.getByRole('button', { name: T('pos.cart.pay') })).toBeInTheDocument();
  });

  it('X1: registers a save-before-idle-lock hook that persists the dirty draft and returns its path', async () => {
    m.salesRepo.saveOrder.mockResolvedValue(result());
    await openSeeded({ dirty: true });
    expect(idle.register).toHaveBeenCalled();
    const hook = idle.register.mock.calls.at(-1)![0];
    await expect(hook()).resolves.toBe(`/pos/order/${ids.order}`);
    expect(m.salesRepo.saveOrder).toHaveBeenCalledTimes(1);
    expect(useCartStore.getState().lines).toHaveLength(0);
  });

  it('X1: the hook saves nothing for a clean cart', async () => {
    await openSeeded({ dirty: false });
    const hook = idle.register.mock.calls.at(-1)![0];
    await expect(hook()).resolves.toBeUndefined();
    expect(m.salesRepo.saveOrder).not.toHaveBeenCalled();
  });

  it('works in English too (LTR)', async () => {
    await act(() => i18n.changeLanguage('en'));
    await openSeeded();
    expect(screen.getByRole('button', { name: 'Send to kitchen' })).toBeInTheDocument();
    expect(screen.getByTestId('total').textContent).toBe(plain(12345, 'en'));
  });

  describe('phone tier (ARCHITECTURE 15.8.8)', () => {
    let restore: () => void;
    beforeEach(() => {
      restore = mockBreakpoint('phone');
    });
    afterEach(() => restore());

    it('shows a cart bar with the shared total and renders the cart only inside the sheet', async () => {
      seedCart({ expectedVersion: 1, status: 'open' });
      renderSell(`/pos/order/${ids.order}`);
      const bar = await screen.findByTestId('cart-bar');
      // no inline cart on a phone: no lines, no totals until the sheet opens
      expect(screen.queryByTestId('cart-line')).toBeNull();
      expect(screen.queryByTestId('total')).toBeNull();
      expect(shared.computeOrderTotals).toHaveBeenCalled();
      expect(within(bar).getByTestId('cart-bar-total').textContent).toBe(plain(12345, 'ar'));

      fireEvent.click(within(bar).getByRole('button'));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getAllByTestId('cart-line')).toHaveLength(1);
      expect(screen.getAllByTestId('cart-line')).toHaveLength(1); // rendered once
      expect(within(dialog).getByTestId('total').textContent).toBe(plain(12345, 'ar'));
    });

    it('the bar is shown for an empty cart and the sheet closes after Hold', async () => {
      m.salesRepo.holdOrder.mockResolvedValue(result({ status: 'held' }));
      seedCart({ expectedVersion: 1, status: 'open' });
      renderSell(`/pos/order/${ids.order}`);
      fireEvent.click(within(await screen.findByTestId('cart-bar')).getByRole('button'));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: T('pos.cart.hold') }));
      await waitFor(() => expect(m.salesRepo.holdOrder).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });
});
