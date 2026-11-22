import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import i18n from '../i18n';
import {
  BIND_BLOCKING_STORES,
  DEV_STORE_NAMES,
  UnsyncedDataError,
  bindDevice,
  db,
  getMeta,
  setMeta,
  type OutboxRow,
} from '../db/dexie';
import { RegisterDevice } from '../features/auth/RegisterDevice';
import { useDeviceStore } from '../stores/device-store';
import { pullOnce } from '../sync/pull';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { TOKEN, fullPull, ids, json, resetAll } from './sync-fixtures';

const info = { id: 'new-device', code: 'P02', name: 'Till 2', type: 'pos' as const };
const chain = { lastCounter: 0, lastHash: 'pih-new' };
const op = (opId = '01900000-0000-7000-8000-0000000000ff'): OutboxRow => ({
  opId,
  entity: 'order',
  action: 'settle',
  payload: {},
  clientTs: '2026-11-19T10:00:00.000Z',
  attempts: 0,
  lastError: null,
});

describe('bindDevice guard (unsynced data)', () => {
  beforeEach(async () => {
    await resetAll({ register: false });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('first-time registration binds normally', async () => {
    await useDeviceStore.getState().register('dvt_first', info, chain);
    expect(await getMeta('deviceToken')).toBe('dvt_first');
    expect(await getMeta('invoiceChain')).toEqual(chain);
    expect(useDeviceStore.getState().deviceToken).toBe('dvt_first');
  });

  it.each(BIND_BLOCKING_STORES)(
    'a row in %s blocks re-binding and nothing is written',
    async (store) => {
      await useDeviceStore.getState().register(
        TOKEN,
        { ...info, id: ids.device },
        {
          lastCounter: 7,
          lastHash: 'h7',
        },
      );
      await setMeta('pullCursor', 'v1:5');
      await db.items.put(fullPull().entities.items[0]!);
      await db.table(store).put(store === 'outboxFailed' ? { ...op(), failedAt: 'x' } : op());

      const err = await useDeviceStore
        .getState()
        .register('dvt_new', info, chain)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnsyncedDataError);
      expect((err as UnsyncedDataError).counts[store]).toBe(1);

      expect(await getMeta('deviceToken')).toBe(TOKEN);
      expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 7, lastHash: 'h7' });
      expect(await getMeta('pullCursor')).toBe('v1:5');
      expect(await db.items.count()).toBe(1);
      expect(useDeviceStore.getState().deviceToken).toBe(TOKEN);
    },
  );

  it('synced DEV rows (empty outboxes) do not block: the bind clears them and ticketSeq', async () => {
    expect([...BIND_BLOCKING_STORES]).toEqual(['outbox', 'outboxFailed']);
    await useDeviceStore
      .getState()
      .register(TOKEN, { ...info, id: ids.device }, { lastCounter: 7, lastHash: 'h7' });
    for (const store of DEV_STORE_NAMES) {
      await db.table(store).put({
        id: `r-${store}`,
        orderId: 'o1',
        counter: 1,
        deviceId: 'd',
        invoiceNumber: 'P01-1',
      });
    }
    await setMeta('ticketSeq', { shiftId: 's1', last: 4 });
    await useDeviceStore.getState().register('dvt_new', info, chain);
    for (const store of DEV_STORE_NAMES) expect(await db.table(store).count()).toBe(0);
    expect(await getMeta('ticketSeq')).toBeUndefined();
    expect(await getMeta('invoiceChain')).toEqual(chain);
    expect(await getMeta('deviceToken')).toBe('dvt_new');
  });

  it('a re-bind without a server chain does not continue the old device chain', async () => {
    await useDeviceStore
      .getState()
      .register(TOKEN, { ...info, id: ids.device }, { lastCounter: 7, lastHash: 'h7' });
    await useDeviceStore.getState().register('dvt_new', info);
    expect(await getMeta('invoiceChain')).toBeUndefined();
  });

  it('a revoked device that still has outbox rows cannot re-bind', async () => {
    await useDeviceStore.getState().register(TOKEN, { ...info, id: ids.device }, chain);
    const responses = [
      json(fullPull()),
      json({ error: { code: 'DEVICE_REVOKED', message: 'x' } }, 401),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(responses.shift()!)),
    );
    setDeviceRevokedHandler(() => undefined);
    await pullOnce();
    await db.outbox.put(op());
    expect(await pullOnce()).toEqual({ status: 'revoked' });
    expect(await getMeta('deviceToken')).toBeUndefined();

    await expect(bindDevice('dvt_new', info, chain)).rejects.toBeInstanceOf(UnsyncedDataError);
    expect(await getMeta('deviceToken')).toBeUndefined();
    expect(await db.outbox.count()).toBe(1);
    expect(await getMeta('invoiceChain')).toEqual(chain);
  });
});

describe('RegisterDevice screen', () => {
  beforeEach(async () => {
    await resetAll({ register: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  const renderScreen = () =>
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nextProvider i18n={i18n}>
          <MemoryRouter>
            <RegisterDevice />
          </MemoryRouter>
        </I18nextProvider>
      </QueryClientProvider>,
    );

  it('shows the unsynced-data message and does not create a server device', async () => {
    await db.outbox.put({ ...op(), entity: 'shift', action: 'open' });
    const fetch = vi.fn(() => Promise.resolve(json({})));
    vi.stubGlobal('fetch', fetch);
    renderScreen();
    fireEvent.change(screen.getByLabelText(i18n.t('device.name'), { exact: false }), {
      target: { value: 'Till 2' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: i18n.t('device.submit') }));
    });
    expect(await screen.findByText(i18n.t('sync.unsyncedBlocksRegister'))).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(await getMeta('deviceToken')).toBeUndefined();
  });

  it('a revoked device with unsynced sales shows the stuck screen instead of the form', async () => {
    await db.outbox.bulkPut([
      op('01900000-0000-7000-8000-0000000000f1'),
      { ...op('01900000-0000-7000-8000-0000000000f2'), action: 'upsert' },
    ]);
    await db.outboxFailed.put({
      ...op('01900000-0000-7000-8000-0000000000f3'),
      action: 'refund',
      failedAt: 'x',
    });
    renderScreen();
    expect(await screen.findByText(i18n.t('sync.stuckSales', { count: 2 }))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('sync.stuckOps', { count: 3 }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('device.submit') })).toBeNull();
  });
});
