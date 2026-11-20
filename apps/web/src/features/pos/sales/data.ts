import { useLiveQuery } from 'dexie-react-hooks';
import type { InvoiceDto, OrderAggregate } from '@diyaf/shared';
import { salesRepo } from '../../../db/repos';

export interface SaleRow {
  aggregate: OrderAggregate;
  invoice: InvoiceDto; // the simplified invoice
  creditNote: InvoiceDto | null;
}

/** Paid and refunded sales of a shift with their documents, newest first. undefined = loading. */
export function useShiftSales(shiftId: string | null | undefined): SaleRow[] | undefined {
  return useLiveQuery(async () => {
    if (!shiftId) return [];
    const orders = await salesRepo.listShiftOrders(shiftId);
    const rows: SaleRow[] = [];
    for (const aggregate of orders) {
      if (aggregate.order.status !== 'paid' && aggregate.order.status !== 'refunded') continue;
      const docs = await salesRepo.getInvoicesForOrder(aggregate.order.id);
      const invoice = docs.find((d) => d.type === 'simplified');
      if (!invoice) continue;
      rows.push({
        aggregate,
        invoice,
        creditNote: docs.find((d) => d.type === 'credit_note') ?? null,
      });
    }
    return rows;
  }, [shiftId]);
}

export interface ClosedOrderRow {
  aggregate: OrderAggregate; // status 'cancelled' | 'refunded'
  /** refunded: the simplified invoice; cancelled: null. */
  invoice: InvoiceDto | null;
  /** refunded: the credit note; cancelled: null. */
  creditNote: InvoiceDto | null;
}

/**
 * The /pos/orders Paid and Closed tabs for one shift (decision #121), newest first.
 * Paid = status 'paid'; Closed = 'cancelled' + 'refunded'. undefined = loading.
 */
export function useShiftOrderTabs(
  shiftId: string | null | undefined,
): { paid: SaleRow[]; closed: ClosedOrderRow[] } | undefined {
  return useLiveQuery(async () => {
    if (!shiftId) return { paid: [], closed: [] };
    const orders = await salesRepo.listShiftOrders(shiftId);
    const paid: SaleRow[] = [];
    const closed: ClosedOrderRow[] = [];
    for (const aggregate of orders) {
      const status = aggregate.order.status;
      if (status !== 'paid' && status !== 'refunded' && status !== 'cancelled') continue;
      if (status === 'cancelled') {
        closed.push({ aggregate, invoice: null, creditNote: null });
        continue;
      }
      const docs = await salesRepo.getInvoicesForOrder(aggregate.order.id);
      const invoice = docs.find((d) => d.type === 'simplified') ?? null;
      const creditNote = docs.find((d) => d.type === 'credit_note') ?? null;
      if (status === 'paid') {
        if (invoice) paid.push({ aggregate, invoice, creditNote });
      } else {
        closed.push({ aggregate, invoice, creditNote });
      }
    }
    return { paid, closed };
  }, [shiftId]);
}
