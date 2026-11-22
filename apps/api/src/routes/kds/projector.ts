import {
  isKdsTicketCleared,
  type DeviceType,
  type KdsTicketDto,
  type TicketRemovedEvent,
} from '@diyaf/shared';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../../db/client';
import { devices, orderLines, orders } from '../../db/schema';
import { DOMAIN_EVENT_CHANNEL, domainEvents, type DomainEvent } from '../../services/events';
import {
  buildTicketsForOrders,
  isTooOld,
  loadKdsSnapshot,
  loadKitchenSnapshot,
  toKitchenOrderStatus,
} from './tickets';
import { loadAggregates } from '../orders/service';

/** One open SSE stream (§12.2). `send` never throws; it is a no-op once the connection ended. */
export interface StreamConnection {
  deviceId: string;
  deviceType: DeviceType;
  /** Projection this stream gets (`?view=`, default by device type). */
  view: 'kds' | 'pos';
  tenantId: string;
  branchId: string;
  send: (event: string, data: unknown) => void;
  end: () => void;
}

const branchKey = (tenantId: string, branchId: string) => `${tenantId}:${branchId}`;

/**
 * Per-app projector (ARCHITECTURE §12.2): keeps the open connections per branch and, for every
 * relevant domain event, queues a job on that branch's SERIAL queue. Each job re-reads the order
 * from the DB after commit, so delivery order = state order even when requests commit close
 * together. The server has no timers for tickets (clients hide ready tickets at clearAt).
 */
export function createProjector(db: Db, log?: FastifyBaseLogger) {
  const registry = new Map<string, Set<StreamConnection>>();
  const queues = new Map<string, Promise<void>>();

  function enqueue(key: string, job: () => Promise<void>): Promise<void> {
    const prev = queues.get(key) ?? Promise.resolve();
    const next = prev.then(job).catch((err) => {
      log?.error({ err }, 'kds projector job failed');
    });
    queues.set(key, next);
    void next.then(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
    return next;
  }

  async function projectOrder(
    tenantId: string,
    branchId: string,
    orderId: string,
    kitchenChanged: boolean,
  ): Promise<void> {
    const conns = [...(registry.get(branchKey(tenantId, branchId)) ?? [])];
    if (conns.length === 0) return;
    const kds = conns.filter((c) => c.view === 'kds');
    const [order] = await db
      .select()
      .from(orders)
      .where(
        and(eq(orders.id, orderId), eq(orders.tenantId, tenantId), eq(orders.branchId, branchId)),
      )
      .limit(1);
    if (!order) return;
    const live = order.deletedAt === null;

    if (kds.length > 0) {
      // every station that has EVER had a sent line on the order (live or soft-deleted)
      const keys = await db
        .selectDistinct({ stationId: orderLines.stationId })
        .from(orderLines)
        .where(
          and(
            eq(orderLines.tenantId, tenantId),
            eq(orderLines.orderId, orderId),
            isNotNull(orderLines.sentAt),
          ),
        );
      const stationIds = keys.map((k) => k.stationId);
      const nowMs = Date.now();
      const tickets: KdsTicketDto[] =
        live && order.status !== 'cancelled'
          ? ((await buildTicketsForOrders(db, tenantId, [order])).get(orderId) ?? [])
          : [];
      const cancelled = !live || order.status === 'cancelled';
      for (const stationId of stationIds) {
        const t = tickets.find((x) => x.stationId === stationId);
        if (t && !isTooOld(t, nowMs) && !isKdsTicketCleared(t, nowMs)) {
          for (const c of kds) c.send('ticket', { ticket: t });
          continue;
        }
        let reason: TicketRemovedEvent['reason'];
        if (cancelled) reason = 'cancelled';
        else if (!t || isTooOld(t, nowMs)) reason = 'removed';
        else reason = t.paidAt !== null && t.clearAt === t.paidAt ? 'paid' : 'cleared';
        const payload: TicketRemovedEvent = {
          ticketId: `${orderId}:${stationId ?? 'none'}`,
          orderId,
          stationId,
          reason,
          ticket: reason === 'paid' || reason === 'cleared' ? (t as KdsTicketDto) : null,
        };
        for (const c of kds) c.send('ticket_removed', payload);
      }
    }

    if (kitchenChanged && live) {
      const pos = conns.filter((c) => c.view === 'pos' && c.deviceId === order.deviceId);
      if (pos.length > 0) {
        const [agg] = await loadAggregates(db, tenantId, [order]);
        const [dev] = await db
          .select({ code: devices.code })
          .from(devices)
          .where(and(eq(devices.id, order.deviceId), eq(devices.tenantId, tenantId)))
          .limit(1);
        const status = toKitchenOrderStatus(order, dev?.code ?? '', agg?.lines ?? []);
        for (const c of pos) c.send('kitchen_status', status);
      }
    }
  }

  function onEvent(e: DomainEvent): void {
    if (e.type === 'access.blocked') {
      for (const [key, set] of [...registry]) {
        const [t, b] = key.split(':');
        if (t === e.tenantId && (e.branchId === null || b === e.branchId))
          for (const c of [...set]) c.end();
      }
      return;
    }
    if (
      e.type !== 'order.changed' &&
      e.type !== 'order.settled' &&
      e.type !== 'order.refunded' &&
      e.type !== 'kitchen.changed'
    )
      return;
    const key = branchKey(e.tenantId, e.branchId);
    if (!registry.has(key)) return;
    void enqueue(key, () =>
      projectOrder(e.tenantId, e.branchId, e.orderId, e.type === 'kitchen.changed'),
    );
  }
  domainEvents.on(DOMAIN_EVENT_CHANNEL, onEvent);

  /** Registers the connection and queues its snapshot job (full replacement on the client). */
  function register(conn: StreamConnection): () => void {
    const key = branchKey(conn.tenantId, conn.branchId);
    let set = registry.get(key);
    if (!set) registry.set(key, (set = new Set()));
    set.add(conn);
    void enqueue(key, async () => {
      if (!set?.has(conn)) return;
      if (conn.view === 'kds') {
        conn.send('snapshot', await loadKdsSnapshot(db, conn.tenantId, conn.branchId, null));
      } else {
        const ordersStatus = await loadKitchenSnapshot(
          db,
          conn.tenantId,
          conn.branchId,
          conn.deviceId,
        );
        conn.send('kitchen_snapshot', {
          orders: ordersStatus,
          serverTime: new Date().toISOString(),
        });
      }
    });
    return () => {
      const s = registry.get(key);
      s?.delete(conn);
      if (s && s.size === 0) registry.delete(key);
    };
  }

  function closeAll(): void {
    domainEvents.off(DOMAIN_EVENT_CHANNEL, onEvent);
    for (const set of registry.values()) for (const c of [...set]) c.end();
    registry.clear();
  }

  /** Test/diagnostics: number of open connections. */
  const connectionCount = () => [...registry.values()].reduce((n, s) => n + s.size, 0);

  return { register, closeAll, connectionCount, drain: () => Promise.all([...queues.values()]) };
}
export type Projector = ReturnType<typeof createProjector>;

/** Device row still active? (the 5-minute revoke check of an open stream) */
export async function isDeviceRevoked(
  db: Db,
  tenantId: string,
  deviceId: string,
): Promise<boolean> {
  const [d] = await db
    .select({ revokedAt: devices.revokedAt, deletedAt: devices.deletedAt })
    .from(devices)
    .where(and(eq(devices.id, deviceId), eq(devices.tenantId, tenantId), isNull(devices.deletedAt)))
    .limit(1);
  return !d || d.revokedAt !== null;
}
