import { useLiveQuery } from 'dexie-react-hooks';
import type { OrderKitchenSummary } from '@diyaf/shared';
import { kitchenRepo } from './kitchen';

/*
 * Live kitchen badges on the POS (M3.0 contract; offline-sync-engineer, M3.3b). They re-render
 * when the kitchen feed copies server status into Dexie orderLines (decision #88).
 * Screens: Ready/Preparing badge on /pos/orders rows, /pos/tables tiles and the cart header.
 */

/** Summaries keyed by orderId (active + paid orders of the open shift). */
export function useKitchenSummaries(): Record<string, OrderKitchenSummary> | undefined {
  return useLiveQuery(() => kitchenRepo.getKitchenSummaries(), []);
}

/** One order's summary; null when the order is not local. */
export function useOrderKitchenSummary(
  orderId: string | null | undefined,
): OrderKitchenSummary | null | undefined {
  return useLiveQuery(
    async () => (orderId ? ((await kitchenRepo.getOrderKitchenSummary(orderId)) ?? null) : null),
    [orderId],
  );
}
