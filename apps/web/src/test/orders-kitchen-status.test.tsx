import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import i18n from '../i18n';
import { OrdersPage } from '../features/pos/OrdersPage';

const order = {
  order: {
    id: 'o1',
    ticketNo: 1,
    status: 'open',
    type: 'takeaway',
    tableId: null,
    total: 1000,
    version: 1,
    createdAt: '2026-11-20T09:00:00.000Z',
  },
};
vi.mock('../db/repos', () => ({
  salesRepo: {},
  useOpenOrders: () => [order],
  useOpenShift: () => ({ id: 's1' }),
  useKitchenSummaries: () => ({ o1: { state: 'ready', servedAt: '2026-11-20T09:30:00.000Z' } }),
}));
vi.mock('../features/pos/sales/data', () => ({
  useShiftOrderTabs: () => ({ paid: [], closed: [] }),
}));
vi.mock('../features/pos/data', () => ({ useTableNames: () => ({}) }));

it('shows Served on the orders list when the kitchen summary has servedAt', async () => {
  await i18n.changeLanguage('en');
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <OrdersPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
  expect(screen.getByTestId('kitchen-badge')).toHaveAttribute('data-state', 'served');
});
