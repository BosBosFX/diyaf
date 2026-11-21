import { z } from 'zod';
import { DEVICE_TYPES, KITCHEN_STATUSES, ORDER_STATUSES, ORDER_TYPES } from '../constants';
import { isoDateTimeSchema, uuidSchema } from './common';

/*
 * Kitchen display (KDS) + POS kitchen feed contracts (M3.0). ARCHITECTURE §12.1–§12.2.
 *
 * A TICKET = one order × one kitchen station (order_lines.station_id snapshot; null = "no
 * station"). It holds every LIVE line of the order that was sent to the kitchen (sentAt set) for
 * that station. Ticket ids are derived (`kdsTicketId`), never stored.
 * Station filter: a KDS filtered to station S shows tickets of S AND tickets with stationId null
 * (unassigned items are never lost); a KDS with filter null shows everything.
 * KDS is ONLINE-ONLY: nothing here is stored in Dexie.
 */

// ───────────────────────────── constants ─────────────────────────────

/** Kitchen statuses a SENT line can have (KITCHEN_STATUSES minus 'pending'). Column order. */
export const KDS_LINE_STATUSES = ['new', 'preparing', 'ready'] as const;
export type KdsLineStatus = (typeof KDS_LINE_STATUSES)[number];
/** Kitchen-status targets of POST /kds/tickets/:orderId/status (forward only; no undo in the MVP). */
export const KDS_STATUS_TARGETS = ['preparing', 'ready'] as const;
export type KdsStatusTarget = (typeof KDS_STATUS_TARGETS)[number];
/**
 * M6 X2 (decision #130): the "Served" step. NOT a kitchen_status value: it stamps served_at on
 * lines that are already 'ready' (kitchen_status stays 'ready'). It exists only in the REQUEST body
 * (new clients → new server); nothing the server SENDS gains an enum value, so pre-M6 clients keep
 * parsing every response and event.
 */
export const KDS_SERVED_TARGET = 'served' as const;
/** Every value of the status request body: KDS_STATUS_TARGETS + 'served'. */
export const KDS_STATUS_BODY_TARGETS = [...KDS_STATUS_TARGETS, KDS_SERVED_TARGET] as const;
export type KdsStatusBodyTarget = (typeof KDS_STATUS_BODY_TARGETS)[number];

/** A ready ticket leaves the board this long after readyAt (or at payment, see kdsClearAt). */
export const KDS_READY_CLEAR_MS = 5 * 60_000;
/** Elapsed-time colour thresholds (from activeSince): ≥ 10 min warn, ≥ 20 min late. */
export const KDS_WARN_AFTER_MS = 10 * 60_000;
export const KDS_LATE_AFTER_MS = 20 * 60_000;
/** Recall list: tickets cleared within this window, newest clear first, at most KDS_RECALL_MAX. */
export const KDS_RECALL_WINDOW_MS = 30 * 60_000;
export const KDS_RECALL_MAX = 20;
/** Safety cap: lines sent longer ago than this never appear on the board (forgotten tickets). */
export const KDS_MAX_TICKET_AGE_MS = 12 * 60 * 60_000;
/** Server writes `: ping` every 20 s; the client reconnects after 45 s without any bytes. */
export const KDS_PING_INTERVAL_MS = 20_000;
export const KDS_STREAM_IDLE_TIMEOUT_MS = 45_000;

/** `<orderId>:<stationId | 'none'>`. Stable key of a ticket on the server and the client. */
export function kdsTicketId(orderId: string, stationId: string | null): string {
  return `${orderId}:${stationId ?? 'none'}`;
}

// ───────────────────────────── ticket DTO ─────────────────────────────

export const kdsLineStatusSchema = z.enum(KDS_LINE_STATUSES);
const tsOrNull = isoDateTimeSchema.nullable();

export const kdsTicketModifierSchema = z.object({
  nameAr: z.string(),
  nameEn: z.string(),
  qty: z.number().int().min(1),
});

export const kdsTicketLineSchema = z.object({
  /** order_lines.id (the lineIds of a status request). */
  id: uuidSchema,
  lineNo: z.number().int().min(1),
  itemId: uuidSchema,
  nameAr: z.string(),
  nameEn: z.string(),
  qty: z.number().int().min(1),
  note: z.string().nullable(),
  /** By group sort order as stored (order_line_modifiers order); names only, no prices. */
  modifiers: z.array(kdsTicketModifierSchema),
  kitchenStatus: kdsLineStatusSchema,
  sentAt: isoDateTimeSchema,
  preparingAt: tsOrNull,
  readyAt: tsOrNull,
  /** M6 X2 (#130): set only on a 'ready' line; absent ≡ null (pre-M6 server). */
  servedAt: tsOrNull.optional(),
});
export type KdsTicketLine = z.infer<typeof kdsTicketLineSchema>;

export const kdsTicketSchema = z.object({
  /** kdsTicketId(orderId, stationId). */
  id: z.string(),
  orderId: uuidSchema,
  /** null = lines whose item has no station (shown on every KDS). */
  stationId: uuidSchema.nullable(),
  branchId: uuidSchema,
  /** The POS device that owns the order. */
  deviceId: uuidSchema,
  deviceCode: z.string(),
  ticketNo: z.number().int().min(1),
  /** formatTicketLabel(deviceCode, ticketNo), e.g. 'P01-7'. */
  ticketLabel: z.string(),
  orderType: z.enum(ORDER_TYPES),
  /** Never 'cancelled' on a live ticket (a cancel removes the ticket). */
  orderStatus: z.enum(ORDER_STATUSES),
  tableId: uuidSchema.nullable(),
  tableName: z.string().nullable(),
  guests: z.number().int().nullable(),
  /** Takeaway/delivery customer name (shown on the ticket), else null. */
  customerName: z.string().nullable(),
  /** orders.note. */
  orderNote: z.string().nullable(),
  /** The lowest status of its lines (new < preparing < ready): shared deriveKdsTicketStatus. */
  status: kdsLineStatusSchema,
  /** min(line.sentAt): first send of any of its lines. */
  sentAt: isoDateTimeSchema,
  /**
   * Elapsed-time basis: min(sentAt) of the lines that are not ready yet; all ready → sentAt.
   * A second round sent later restarts the clock for the ticket.
   */
  activeSince: isoDateTimeSchema,
  /** status 'ready' → max(line.readyAt), else null. */
  readyAt: tsOrNull,
  /** orders.paid_at (pay-first takeaway may be paid before it is cooked). */
  paidAt: tsOrNull,
  /**
   * M6 X2 (#130): status 'ready' AND every line has servedAt → max(line.servedAt), else null.
   * Absent ≡ null.
   */
  servedAt: tsOrNull.optional(),
  /**
   * shared kdsClearAt(status, readyAt, paidAt, servedAt): when the ticket leaves the board; null if
   * not ready. A served ticket clears at min(servedAt, the #87 rule).
   */
  clearAt: tsOrNull,
  /** Live sent lines of this order for this station, by lineNo. ≥ 1. */
  lines: z.array(kdsTicketLineSchema).min(1),
});
export type KdsTicketDto = z.infer<typeof kdsTicketSchema>;

// ───────────────────────────── REST ─────────────────────────────

/**
 * GET /kds/tickets?stationId= (device token, pos|kds). stationId omitted → every ticket;
 * given → tickets of that station + stationId null.
 */
export const kdsTicketsQuerySchema = z.object({ stationId: uuidSchema.optional() });
export type KdsTicketsQuery = z.infer<typeof kdsTicketsQuerySchema>;

/** Response of GET /kds/tickets and payload of the `snapshot` stream event. */
export const kdsSnapshotSchema = z.object({
  /** Visible tickets (not cleared at serverTime), oldest activeSince first. */
  tickets: z.array(kdsTicketSchema),
  /** Recall list: cleared within KDS_RECALL_WINDOW_MS (never cancelled ones), newest clear first, ≤ KDS_RECALL_MAX. */
  recent: z.array(kdsTicketSchema),
  serverTime: isoDateTimeSchema,
});
export type KdsSnapshot = z.infer<typeof kdsSnapshotSchema>;

export const kdsStatusParamsSchema = z.object({ orderId: uuidSchema });
export type KdsStatusParams = z.infer<typeof kdsStatusParamsSchema>;

/**
 * POST /kds/tickets/:orderId/status (device token, pos|kds; the acting user travels as `userId`,
 * decision #85). Idempotent by target: lines already at or past `status` are left unchanged.
 */
export const kdsStatusBodySchema = z
  .object({
    /** The ticket's station (null = the "no station" ticket). */
    stationId: uuidSchema.nullable(),
    /** 'preparing' | 'ready' | 'served' (M6, #130: served only touches lines already ready). */
    status: z.enum(KDS_STATUS_BODY_TARGETS),
    /** Optional subset of the ticket's lines (per-line bump); omitted = every line of the ticket. */
    lineIds: z.array(uuidSchema).min(1).max(200).optional(),
    /** The signed-in PIN user (role in KDS_ROLES). */
    userId: uuidSchema,
  })
  .refine((b) => !b.lineIds || new Set(b.lineIds).size === b.lineIds.length, {
    message: 'duplicate_line_id',
    path: ['lineIds'],
  });
export type KdsStatusBody = z.infer<typeof kdsStatusBodySchema>;

export const kdsStatusResponseSchema = z.object({
  /** The ticket after the change (it may already be past clearAt, e.g. a paid order). */
  ticket: kdsTicketSchema,
  /** Lines whose status changed in this request (empty = nothing to do, still 200). */
  changedLineIds: z.array(uuidSchema),
  serverTime: isoDateTimeSchema,
});
export type KdsStatusResponse = z.infer<typeof kdsStatusResponseSchema>;

// ───────────────────────────── POS kitchen feed ─────────────────────────────

/** Order-level kitchen state shown on the POS (badge): shared orderKitchenSummary. */
export const ORDER_KITCHEN_STATES = ['none', 'new', 'preparing', 'ready'] as const;
export type OrderKitchenState = (typeof ORDER_KITCHEN_STATES)[number];

/** Server-owned kitchen fields of one sent line, copied into Dexie orderLines by the POS. */
export const kitchenLineStatusSchema = z.object({
  id: uuidSchema,
  kitchenStatus: z.enum(KITCHEN_STATUSES),
  sentAt: tsOrNull,
  preparingAt: tsOrNull,
  readyAt: tsOrNull,
  /** M6 X2 (#130); absent ≡ null. Copied into Dexie orderLines like readyAt. */
  servedAt: tsOrNull.optional(),
});
export type KitchenLineStatus = z.infer<typeof kitchenLineStatusSchema>;

/** Kitchen state of one order, for the POS device that owns it. */
export const kitchenOrderStatusSchema = z.object({
  orderId: uuidSchema,
  ticketLabel: z.string(),
  tableId: uuidSchema.nullable(),
  /** orderKitchenSummary(live sent lines).state. */
  state: z.enum(ORDER_KITCHEN_STATES),
  /** state 'ready' → max(readyAt), else null. */
  readyAt: tsOrNull,
  /**
   * M6 X2 (#130): state 'ready' AND every live sent line served → max(servedAt), else null.
   * `state` itself never takes a 'served' value (old clients' enum stays valid). Absent ≡ null.
   */
  servedAt: tsOrNull.optional(),
  /** Every LIVE line of the order with sentAt set. */
  lines: z.array(kitchenLineStatusSchema),
});
export type KitchenOrderStatus = z.infer<typeof kitchenOrderStatusSchema>;

// ───────────────────────────── SSE stream: GET /kds/stream ─────────────────────────────
/*
 * Wire format: `event: <name>\ndata: <one-line JSON>\n\n`; heartbeat comment `: ping\n\n` every
 * KDS_PING_INTERVAL_MS. No `id:` lines and no Last-Event-ID replay: every (re)connect starts with
 * `hello` then a full snapshot (decision #86). Unknown event names must be ignored by clients.
 * Device type decides the content:
 *   kds → hello, snapshot, ticket, ticket_removed
 *   pos → hello, kitchen_snapshot, kitchen_status (only orders whose deviceId = this device)
 */

export const KDS_STREAM_EVENTS = [
  'hello',
  'snapshot',
  'ticket',
  'ticket_removed',
  'kitchen_snapshot',
  'kitchen_status',
] as const;
export type KdsStreamEventName = (typeof KDS_STREAM_EVENTS)[number];

export const streamHelloSchema = z.object({
  serverTime: isoDateTimeSchema,
  deviceId: uuidSchema,
  deviceType: z.enum(DEVICE_TYPES),
  branchId: uuidSchema,
  pingIntervalMs: z.number().int().positive(),
});
export type StreamHello = z.infer<typeof streamHelloSchema>;

/** `ticket`: insert or replace this ticket (it is visible at serverTime). */
export const ticketEventSchema = z.object({ ticket: kdsTicketSchema });
export type TicketEvent = z.infer<typeof ticketEventSchema>;

export const TICKET_REMOVED_REASONS = [
  'paid', // ready and the order was paid/refunded after it became ready → straight to recall
  'cleared', // ready and clearAt passed (clients normally clear these themselves); also 'served' (M6 X2, #130: clearAt = servedAt)
  'cancelled', // the order was cancelled: never goes to recall
  'removed', // no live sent lines left for this station (lines removed on the POS)
] as const;
export type TicketRemovedReason = (typeof TICKET_REMOVED_REASONS)[number];

/** `ticket_removed`: drop it from the board. Clients ignore unknown ticket ids. */
export const ticketRemovedEventSchema = z.object({
  ticketId: z.string(),
  orderId: uuidSchema,
  stationId: uuidSchema.nullable(),
  reason: z.enum(TICKET_REMOVED_REASONS),
  /** The last state (reasons paid/cleared, for the recall list); null for cancelled/removed. */
  ticket: kdsTicketSchema.nullable(),
});
export type TicketRemovedEvent = z.infer<typeof ticketRemovedEventSchema>;

/**
 * `kitchen_snapshot` (pos): every live, non-cancelled order of THIS device in an OPEN shift that
 * has ≥ 1 live sent line. Replaces nothing wholesale: the POS applies each order's lines.
 */
export const kitchenSnapshotEventSchema = z.object({
  orders: z.array(kitchenOrderStatusSchema),
  serverTime: isoDateTimeSchema,
});
export type KitchenSnapshotEvent = z.infer<typeof kitchenSnapshotEventSchema>;

/** `kitchen_status` (pos): one order's kitchen state after a status change. */
export const kitchenStatusEventSchema = kitchenOrderStatusSchema;
export type KitchenStatusEvent = KitchenOrderStatus;
