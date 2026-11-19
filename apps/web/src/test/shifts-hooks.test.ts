vi.mock('@diyaf/shared', async (orig) =>
  (await import('./shared-fallback')).withSharedFallbacks(await orig()),
);

import { renderHook, waitFor } from '@testing-library/react';
import {
  useActiveOrderCount,
  useCloseReveal,
  useCashMovements,
  useKitchenSummaries,
  useLastClosedShift,
  useOrderKitchenSummary,
  useShift,
  useShiftReport,
} from '../db/repos';
import { kitchenRepo } from '../db/repos/kitchen';
import { salesRepo } from '../db/repos/sales';
import { shiftRepo } from '../db/repos/shifts';
import { draft, seedSales } from './sales-fixtures';
import { ids } from './sync-fixtures';

const cashier = ids.cashier;

beforeEach(async () => {
  await seedSales();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );
});
afterEach(() => vi.unstubAllGlobals());

it('shift hooks follow Dexie live: X report, movements, active count, close → Z', async () => {
  const s = await salesRepo.openShift({ openingFloat: 10_000, userId: cashier });
  const x = renderHook(() => useShiftReport(s.id, 'x'));
  const z = renderHook(() => useShiftReport(s.id, 'z'));
  const moves = renderHook(() => useCashMovements(s.id));
  const active = renderHook(() => useActiveOrderCount());
  const shift = renderHook(() => useShift(s.id));
  const last = renderHook(() => useLastClosedShift());
  const reveal = renderHook(() => useCloseReveal());
  await waitFor(() => expect(reveal.result.current).toBeNull());
  await waitFor(() => expect(x.result.current?.cash.expected).toBe(10_000));
  await waitFor(() => expect(z.result.current).toBeNull());
  await waitFor(() => expect(last.result.current).toBeNull());

  await shiftRepo.addCashMovement({
    type: 'in',
    amount: 500,
    reason: 'coins',
    userId: cashier,
    approvedBy: null,
  });
  await waitFor(() => expect(x.result.current?.cash.expected).toBe(10_500));
  await waitFor(() => expect(moves.result.current).toHaveLength(1));

  const o = await salesRepo.saveOrder(draft());
  await waitFor(() => expect(active.result.current).toBe(1));
  await salesRepo.cancelOrder({
    orderId: o.order.id,
    expectedVersion: o.order.version,
    reason: 'x',
    userId: cashier,
    approvedBy: null,
  });
  await waitFor(() => expect(active.result.current).toBe(0));

  await shiftRepo.previewClose(10_500);
  await waitFor(() => expect(reveal.result.current?.firstCount).toBe(10_500));
  await shiftRepo.closeShift({
    countedCash: 10_500,
    expectedCash: 10_500,
    userId: cashier,
    approvedBy: null,
  });
  await waitFor(() => expect(x.result.current).toBeNull());
  await waitFor(() => expect(z.result.current?.kind).toBe('z'));
  await waitFor(() => expect(shift.result.current?.status).toBe('closed'));
  await waitFor(() => expect(last.result.current?.id).toBe(s.id));
  await waitFor(() => expect(reveal.result.current).toBeNull());
});

it('kitchen badges re-render when the feed copies server status', async () => {
  await salesRepo.openShift({ openingFloat: 0, userId: cashier });
  const agg = await salesRepo.sendToKitchen(draft());
  const all = renderHook(() => useKitchenSummaries());
  const one = renderHook(() => useOrderKitchenSummary(agg.order.id));
  await waitFor(() => expect(one.result.current?.state).toBe('new'));
  const readyAt = new Date().toISOString();
  await kitchenRepo.applyKitchenStatuses([
    {
      orderId: agg.order.id,
      ticketLabel: 'P01-1',
      tableId: null,
      state: 'ready',
      readyAt,
      lines: [
        {
          id: agg.lines[0]!.id,
          kitchenStatus: 'ready',
          sentAt: agg.lines[0]!.sentAt,
          preparingAt: readyAt,
          readyAt,
        },
      ],
    },
  ]);
  await waitFor(() => expect(one.result.current?.state).toBe('ready'));
  await waitFor(() => expect(all.result.current?.[agg.order.id]?.state).toBe('ready'));
});
