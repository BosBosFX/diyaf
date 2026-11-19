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
