/*
 * Ticket numbers (M2.2). Per device, reset per shift; stored in Dexie meta.ticketSeq
 * (same shape as the web `TicketSeq`). A number is consumed when an order is first persisted;
 * cancelled orders keep theirs (no reuse).
 */

export type TicketSeqState = { shiftId: string | null; last: number };

/**
 * The state after allocating one ticket for `shiftId`: { shiftId, last: n } where n = 1 when
 * current is null/undefined or belongs to another shift, else current.last + 1.
 * The allocated ticket number is `result.last`.
 */
export function nextTicketSeq(
  current: TicketSeqState | null | undefined,
  shiftId: string,
): TicketSeqState {
  if (!current || current.shiftId !== shiftId) return { shiftId, last: 1 };
  return { shiftId, last: current.last + 1 };
}

/** 'P01-7' (no padding): KDS ticket, order lists, receipt "Order No.". */
export function formatTicketLabel(deviceCode: string, ticketNo: number): string {
  return `${deviceCode}-${ticketNo}`;
}
