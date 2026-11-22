import { EventEmitter } from 'node:events';

/**
 * In-process domain event bus. Push publishes AFTER an op's transaction commits; M3 (KDS SSE)
 * subscribes here. Single-process by design in the MVP (decision log); swap for a broker later.
 */
export type DomainEvent =
  | {
      type: 'order.changed';
      tenantId: string;
      branchId: string;
      orderId: string;
      status: string;
      /** Ids of lines that went pending -> new in this op (KDS tickets to show). */
      newLineIds: string[];
    }
  | {
      type: 'order.settled';
      tenantId: string;
      branchId: string;
      orderId: string;
      invoiceId: string;
    }
  | {
      type: 'order.refunded';
      tenantId: string;
      branchId: string;
      orderId: string;
      invoiceId: string;
    }
  | { type: 'shift.opened'; tenantId: string; branchId: string; shiftId: string; deviceId: string }
  | { type: 'shift.closed'; tenantId: string; branchId: string; shiftId: string; deviceId: string }
  | {
      type: 'cash_movement.created';
      tenantId: string;
      branchId: string;
      shiftId: string;
      cashMovementId: string;
    }
  /**
   * M14 (#158, #160): access was blocked (tenant suspended: branchId null = every branch; branch
   * deactivated). Open SSE streams of the scope end; the reconnect gets the 403.
   */
  | { type: 'access.blocked'; tenantId: string; branchId: string | null }
  /** The status API changed kitchen lines of an order (the projector re-reads the DB, §12.2). */
  | { type: 'kitchen.changed'; tenantId: string; branchId: string; orderId: string };

export const domainEvents = new EventEmitter();
domainEvents.setMaxListeners(100);

export const DOMAIN_EVENT_CHANNEL = 'domain';

/** Fire-and-forget; a failing listener must never affect a committed op. */
export function publishDomainEvent(event: DomainEvent): void {
  try {
    domainEvents.emit(DOMAIN_EVENT_CHANNEL, event);
  } catch {
    // listeners are isolated from the sync path
  }
}
