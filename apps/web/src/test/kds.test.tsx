import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import type { KdsTicketDto } from '@diyaf/shared';
import i18n from '../i18n';
import { KdsPage } from '../features/kds/KdsPage';
import { KitchenBadge } from '../features/kds/KitchenBadge';
import { TicketCard } from '../features/kds/TicketCard';
import { mockBreakpoint } from './utils/viewport';
import { useAuthStore } from '../stores/auth-store';

const m = vi.hoisted(() => ({
  board: {
    columns: { new: [], preparing: [], ready: [] } as Record<string, unknown[]>,
    connection: 'open',
    synced: true,
  },
  recall: [] as unknown[],
  bumpTicket: vi.fn(),
  recallTicket: vi.fn(),
  now: 0,
}));
vi.mock('../sync/kds-feed', () => ({
  useKdsBoard: () => m.board,
  useKdsRecall: () => m.recall,
  useServerNow: () => m.now,
  bumpTicket: m.bumpTicket,
  recallTicket: m.recallTicket,
  subscribeKdsNewTicket: () => () => undefined,
  KdsBumpError: class extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
}));
vi.mock('../features/kds/data', () => ({
  useKdsStations: () => [
    { id: 's1', nameAr: 'الشواية', nameEn: 'Grill' },
    { id: 's2', nameAr: 'المشروبات', nameEn: 'Drinks Bar' },
  ],
  useDeviceStationId: () => null,
}));
vi.mock('../lib/session', () => ({ logout: vi.fn() }));

const T0 = Date.parse('2026-11-19T10:00:00.000Z');

const ticket = (over: Partial<KdsTicketDto> = {}): KdsTicketDto =>
  ({
    id: 'o1:none',
    orderId: 'o1',
    stationId: null,
    ticketLabel: 'P01-7',
    orderType: 'dine_in',
    tableName: 'T4',
    guests: 2,
    customerName: null,
    orderNote: null,
    status: 'new',
    activeSince: new Date(T0).toISOString(),
    lines: [
      {
        id: 'l1',
        nameAr: 'برجر',
        nameEn: 'Burger',
        qty: 2,
        note: 'no onions',
        modifiers: [{ nameAr: 'جبنة', nameEn: 'Cheese', qty: 1 }],
        kitchenStatus: 'new',
      },
    ],
    ...over,
  }) as unknown as KdsTicketDto;

const wrap = (ui: React.ReactElement) =>
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nextProvider>,
  );

beforeEach(async () => {
  await act(() => i18n.changeLanguage('en'));
  vi.clearAllMocks();
  m.now = T0;
  m.board = { columns: { new: [], preparing: [], ready: [] }, connection: 'open', synced: true };
  m.recall = [];
  m.bumpTicket.mockResolvedValue(undefined);
  useAuthStore.setState({
    user: { id: 'u1', role: 'kitchen', amr: 'pin', nameAr: 'مطبخ', nameEn: 'Kitchen' } as never,
  });
});

describe('TicketCard', () => {
  const card = (now: number, t = ticket()) =>
    wrap(
      <TicketCard
        ticket={t}
        now={now}
        disabled={false}
        busy={false}
        onBump={vi.fn()}
        onBumpLine={vi.fn()}
      />,
    );

  it.each([
    [5 * 60_000, 'ok'],
    [10 * 60_000, 'warn'],
    [20 * 60_000, 'late'],
  ])('timer after %i ms is %s', (elapsed, level) => {
    card(T0 + elapsed);
    expect(screen.getByTestId('kds-ticket')).toHaveAttribute('data-level', level);
  });

  it('shows label, table, modifiers and notes', () => {
    card(T0 + 1000);
    expect(screen.getByText('P01-7')).toBeInTheDocument();
    expect(screen.getByText(/T4/)).toBeInTheDocument();
    expect(screen.getByText('Cheese')).toBeInTheDocument();
    expect(screen.getByText('no onions')).toBeInTheDocument();
  });
});

describe('KdsPage', () => {
  it('bumps a new ticket to preparing and a preparing one to ready', () => {
    m.board.columns = {
      new: [ticket()],
      preparing: [ticket({ id: 'o2:none', orderId: 'o2', status: 'preparing' })],
      ready: [],
    };
    wrap(<KdsPage />);
    fireEvent.click(
      within(screen.getByTestId('kds-col-new')).getByRole('button', { name: i18n.t('kds.start') }),
    );
    expect(m.bumpTicket).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: 'preparing',
        ticket: expect.objectContaining({ orderId: 'o1' }),
      }),
    );
    fireEvent.click(
      within(screen.getByTestId('kds-col-preparing')).getByRole('button', {
        name: i18n.t('kds.markReady'),
      }),
    );
    expect(m.bumpTicket).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: 'ready',
        ticket: expect.objectContaining({ orderId: 'o2' }),
      }),
    );
  });

  it('bumps one line only', () => {
    m.board.columns = { new: [ticket()], preparing: [], ready: [] };
    wrap(<KdsPage />);
    fireEvent.click(screen.getByRole('button', { name: /Burger/ }));
    expect(m.bumpTicket).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'preparing', lineIds: ['l1'] }),
    );
  });

  it('disables bumping and shows the banner while reconnecting', () => {
    m.board = {
      columns: { new: [ticket()], preparing: [], ready: [] },
      connection: 'reconnecting',
      synced: false,
    };
    wrap(<KdsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('kds.banner'));
    expect(screen.getByRole('button', { name: i18n.t('kds.start') })).toBeDisabled();
    expect(screen.getByTestId('kds-connection')).toHaveAttribute('data-state', 'reconnecting');
  });

  it('recalls a cleared ticket from the recall dialog', () => {
    m.recall = [ticket({ id: 'o9:none', ticketLabel: 'P01-9', status: 'ready' })];
    wrap(<KdsPage />);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('kds.recall') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('kds.recallAction') }));
    expect(m.recallTicket).toHaveBeenCalledWith('o9:none');
  });

  it('renders Arabic strings', async () => {
    await act(() => i18n.changeLanguage('ar'));
    wrap(<KdsPage />);
    expect(screen.getByRole('heading', { name: 'شاشة المطبخ' })).toBeInTheDocument();
    expect(screen.getByTestId('kds-col-ready')).toBeInTheDocument();
  });
});

describe('station label and Served (M6)', () => {
  it('names the station on split tickets and shows the split note', () => {
    m.board.columns = {
      new: [
        ticket({ id: 'o1:s1', stationId: 's1' }),
        ticket({ id: 'o1:s2', stationId: 's2' }),
        ticket({ id: 'o3:none', orderId: 'o3', ticketLabel: 'P01-8' }),
      ],
      preparing: [],
      ready: [],
    };
    wrap(<KdsPage />);
    const chips = screen.getAllByTestId('kds-station-chip').map((c) => c.textContent);
    expect(chips).toEqual(['Grill', 'Drinks Bar', 'General']);
    const notes = screen.getAllByTestId('kds-split-note');
    expect(notes).toHaveLength(2);
    expect(notes[0]).toHaveTextContent('Part of an order split across 2 stations');
  });

  it('hides the chip when the filter already names the station and the order is not split', () => {
    localStorage.setItem('diyaf.kds.station', 's1');
    m.board.columns = { new: [ticket({ stationId: 's1' })], preparing: [], ready: [] };
    wrap(<KdsPage />);
    localStorage.clear();
    expect(screen.queryByTestId('kds-station-chip')).toBeNull();
  });

  it('serves a Ready ticket through the feed; New tickets have no Served button', () => {
    m.board.columns = {
      new: [ticket()],
      preparing: [],
      ready: [ticket({ id: 'o2:none', orderId: 'o2', status: 'ready' })],
    };
    wrap(<KdsPage />);
    const served = i18n.t('kds.served');
    expect(screen.getAllByRole('button', { name: served })).toHaveLength(1);
    fireEvent.click(
      within(screen.getByTestId('kds-col-ready')).getByRole('button', { name: served }),
    );
    expect(m.bumpTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'served',
        ticket: expect.objectContaining({ orderId: 'o2' }),
      }),
    );
    expect(m.bumpTicket.mock.calls[0]![0]).not.toHaveProperty('lineIds');
  });

  it('no Served button on an already served (recalled) ticket', () => {
    m.board.columns = {
      new: [],
      preparing: [],
      ready: [ticket({ status: 'ready', servedAt: new Date(T0).toISOString() })],
    };
    wrap(<KdsPage />);
    expect(screen.queryByRole('button', { name: i18n.t('kds.served') })).toBeNull();
  });
});

describe('KdsPage on a phone (M6.4b)', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = mockBreakpoint('phone');
  });
  afterEach(() => restore());

  const board = () => {
    m.board.columns = {
      new: [ticket(), ticket({ id: 'o4:none', orderId: 'o4', ticketLabel: 'P01-9' })],
      preparing: [ticket({ id: 'o2:none', orderId: 'o2', status: 'preparing' })],
      ready: [ticket({ id: 'o5:none', orderId: 'o5', status: 'ready' })],
    };
  };

  it('shows tabs with counts and one column at a time', () => {
    board();
    wrap(<KdsPage />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveTextContent('New2');
    expect(tabs[1]).toHaveTextContent('Preparing1');
    expect(tabs[2]).toHaveTextContent('Ready1');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByTestId('kds-ticket')).toHaveLength(2);
    expect(screen.queryByTestId('kds-col-ready')).toBeNull();
  });

  it('switches tabs and serves from the Ready tab', () => {
    board();
    wrap(<KdsPage />);
    fireEvent.click(screen.getByRole('tab', { name: /Ready/ }));
    expect(screen.getAllByTestId('kds-ticket')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('kds.served') }));
    expect(m.bumpTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'served',
        ticket: expect.objectContaining({ orderId: 'o5' }),
      }),
    );
  });

  it('bumps from the New tab', () => {
    board();
    wrap(<KdsPage />);
    fireEvent.click(screen.getAllByRole('button', { name: i18n.t('kds.start') })[0]!);
    expect(m.bumpTicket).toHaveBeenCalledWith(expect.objectContaining({ status: 'preparing' }));
  });
});

describe('KitchenBadge', () => {
  it('renders nothing for none and a labelled chip for ready', () => {
    const { rerender } = wrap(<KitchenBadge state="none" />);
    expect(screen.queryByTestId('kitchen-badge')).toBeNull();
    rerender(
      <I18nextProvider i18n={i18n}>
        <KitchenBadge state="ready" />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('kitchen-badge')).toHaveTextContent(i18n.t('pos.kitchen.ready'));
  });
});
