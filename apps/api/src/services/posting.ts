import type { Tx } from '../db/client';

/**
 * Accounting posting hook (ARCHITECTURE §5.4.11). Push handlers call it inside the op
 * transaction after their writes: settle -> 'sale', refund -> 'refund' (M3.3 adds cash movements
 * and shift variance).
 */
export type PostingEvent =
  | { sourceType: 'sale' | 'refund'; invoiceId: string }
  | { sourceType: 'cash_in' | 'cash_out'; cashMovementId: string }
  | { sourceType: 'shift_variance'; shiftId: string };

/**
 * M2: returns immediately. M4.2: builds the entry with shared post() and inserts it
 * ON CONFLICT DO NOTHING (idempotent on (tenant_id, source_type, source_id)).
 */
export async function postEvent(
  _tx: Tx,
  _auth: { tenantId: string; branchId: string },
  _event: PostingEvent,
): Promise<void> {
  // intentionally empty until M4.2
}
