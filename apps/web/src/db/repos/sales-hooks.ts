import { useLiveQuery } from 'dexie-react-hooks';
import type { InvoiceDto, OrderAggregate, ReceiptModel, ShiftDto } from '@diyaf/shared';
import { SalesError, salesRepo, type TableOccupancy } from './sales';

/*
 * Live (reactive) reads for the POS screens (M2.0 contract), dexie-react-hooks `useLiveQuery`
 * over salesRepo reads. Convention: `undefined` = still loading; `null` = loaded, not found.
 * Screens re-render on any change to the Dexie stores a query read (from any tab).
 */

/** This device's open shift; null = none (the POS guard redirects to /pos/shift/open). */
export function useOpenShift(): ShiftDto | null | undefined {
  return useLiveQuery(async () => (await salesRepo.getOpenShift()) ?? null, []);
}

/** Preview of the next new order's ticket number (cart header). */
export function useNextTicketNo(): number | undefined {
  return useLiveQuery(async () => {
    try {
      return await salesRepo.nextTicketNo();
    } catch (e) {
      if (e instanceof SalesError) return undefined; // no shift / not bound: nothing to preview
      throw e;
    }
  }, []);
}

/** Active orders (open|held|billed) of this device, oldest first. */
export function useOpenOrders(): OrderAggregate[] | undefined {
  return useLiveQuery(() => salesRepo.listOpenOrders(), []);
}

/** Every order of the shift, newest first (/pos/orders). */
export function useShiftOrders(shiftId: string | null | undefined): OrderAggregate[] | undefined {
  return useLiveQuery(async () => (shiftId ? salesRepo.listShiftOrders(shiftId) : []), [shiftId]);
}

export function useOrder(orderId: string | null | undefined): OrderAggregate | null | undefined {
  return useLiveQuery(
    async () => (orderId ? ((await salesRepo.getOrder(orderId)) ?? null) : null),
    [orderId],
  );
}

/** Simplified invoice + credit note of an order, by counter. */
export function useOrderInvoices(orderId: string | null | undefined): InvoiceDto[] | undefined {
  return useLiveQuery(
    async () => (orderId ? salesRepo.getInvoicesForOrder(orderId) : []),
    [orderId],
  );
}

/** Occupied dine-in tables keyed by tableId (free tables are absent). */
export function useTableOccupancy(): Record<string, TableOccupancy> | undefined {
  return useLiveQuery(() => salesRepo.getTableOccupancy(), []);
}

/** Live salesRepo.getUnsyncedCounts() (revoked screen: "N unsynced sales are stuck"). */
export function useUnsyncedCounts(): { ops: number; sales: number } | undefined {
  return useLiveQuery(() => salesRepo.getUnsyncedCounts(), []);
}

/** The printable receipt for an invoice or credit note. */
export function useReceiptModel(
  invoiceId: string | null | undefined,
  isCopy = false,
): ReceiptModel | null | undefined {
  return useLiveQuery(
    async () =>
      invoiceId ? ((await salesRepo.getReceiptModel(invoiceId, { isCopy })) ?? null) : null,
    [invoiceId, isCopy],
  );
}
