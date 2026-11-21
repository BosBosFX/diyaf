import {
  KDS_ROLES,
  type KdsStatusBody,
  type KdsStatusResponse,
  type KdsTicketDto,
} from '@diyaf/shared';
import type { FastifyBaseLogger } from 'fastify';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { orderLines, orders, users } from '../../db/schema';
import type { DeviceAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { publishDomainEvent } from '../../services/events';
import { buildTicketsForOrders } from './tickets';

/** POST /kds/tickets/:orderId/status (§12.1 "Status change rules"), one transaction. */
export async function changeTicketStatus(
  db: Db,
  dev: DeviceAuth,
  orderId: string,
  body: KdsStatusBody,
  log?: FastifyBaseLogger,
): Promise<KdsStatusResponse> {
  const { stationId, status, userId } = body;
  const result = await db.transaction(async (tx) => {
    // 1. acting user: live, active, tenant, branch null or the device's, role in KDS_ROLES
    const [u] = await tx
      .select({ role: users.role })
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          eq(users.tenantId, dev.tenantId),
          isNull(users.deletedAt),
          eq(users.isActive, true),
          or(isNull(users.branchId), eq(users.branchId, dev.branchId)),
        ),
      )
      .limit(1);
    if (!u || !(KDS_ROLES as readonly string[]).includes(u.role))
      throw new AppError('FORBIDDEN', 'User may not change kitchen status', {
        reason: 'user_not_allowed',
      });

    // 2. lock the order (serialises with push)
    const [order] = await tx
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.tenantId, dev.tenantId),
          eq(orders.branchId, dev.branchId),
          isNull(orders.deletedAt),
        ),
      )
      .for('update')
      .limit(1);
    if (!order) throw new AppError('NOT_FOUND', 'Order not found');
    if (order.status === 'cancelled')
      throw new AppError('CONFLICT', 'Order is cancelled', { reason: 'order_cancelled' });

    // 3. ticket lines
    const ticketLines = await tx
      .select({
        id: orderLines.id,
        kitchenStatus: orderLines.kitchenStatus,
        servedAt: orderLines.servedAt,
      })
      .from(orderLines)
      .where(
        and(
          eq(orderLines.tenantId, dev.tenantId),
          eq(orderLines.orderId, order.id),
          isNull(orderLines.deletedAt),
          isNotNull(orderLines.sentAt),
          sql`${orderLines.stationId} IS NOT DISTINCT FROM ${stationId}`,
        ),
      );
    if (ticketLines.length === 0) throw new AppError('NOT_FOUND', 'Ticket not found');
    const wanted = body.lineIds ? new Set(body.lineIds) : null;
    const scope = ticketLines.filter((l) => !wanted || wanted.has(l.id));

    // 4. forward-only, idempotent by target
    // 'served' (#130) only touches lines already ready and not yet served (no implicit ready).
    const from =
      status === 'preparing' ? ['new'] : status === 'ready' ? ['new', 'preparing'] : ['ready'];
    const changedLineIds = scope
      .filter((l) => from.includes(l.kitchenStatus) && (status !== 'served' || l.servedAt === null))
      .map((l) => l.id);
    if (changedLineIds.length > 0) {
      const now = new Date();
      // 5. line bookkeeping only: never orders.version, no change_seq
      await tx
        .update(orderLines)
        .set({
          ...(status === 'served'
            ? { servedAt: now }
            : {
                kitchenStatus: status,
                ...(status === 'preparing' ? { preparingAt: now } : { readyAt: now }),
              }),
          updatedAt: now,
          version: sql`${orderLines.version} + 1`,
        })
        .where(
          and(
            eq(orderLines.tenantId, dev.tenantId),
            inArray(orderLines.id, changedLineIds),
            inArray(orderLines.kitchenStatus, from),
            ...(status === 'served' ? [isNull(orderLines.servedAt)] : []),
          ),
        );
    }
    const tickets = await buildTicketsForOrders(tx, dev.tenantId, [order]);
    const ticket: KdsTicketDto | undefined = tickets
      .get(order.id)
      ?.find((t) => t.stationId === stationId);
    if (!ticket) throw new AppError('NOT_FOUND', 'Ticket not found');
    return { ticket, changedLineIds, orderId: order.id };
  });

  if (result.changedLineIds.length > 0) {
    log?.info({ userId, orderId, status, lineIds: result.changedLineIds }, 'kds status changed');
    publishDomainEvent({
      type: 'kitchen.changed',
      tenantId: dev.tenantId,
      branchId: dev.branchId,
      orderId: result.orderId,
    });
  }
  return {
    ticket: result.ticket,
    changedLineIds: result.changedLineIds,
    serverTime: new Date().toISOString(),
  };
}
