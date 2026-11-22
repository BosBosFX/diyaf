import { z } from 'zod';
import { UPSERT_ORDER_STATUSES } from '../constants';
import { businessDateSchema, halalasSchema, isoDateTimeSchema, uuidSchema } from './common';
import { shiftReportSchema, signedHalalasSchema } from './shift-report';
import {
  cashMovementDtoObject,
  invoiceDtoSchema,
  MAX_OPENING_FLOAT,
  MAX_ORDER_PAYMENTS,
  orderDtoSchema,
  orderLinesSchema,
  paymentDtoSchema,
  refineCashMovement,
  refineOrderAggregate,
  type InvoiceDto,
  type PaymentDto,
} from './sales';
import {
  itemModifierGroupDtoSchema,
  modifierDtoSchema,
  modifierGroupDtoSchema,
  stationDtoSchema,
} from './catalog';
import { pullCategoryDtoSchema, pullItemDtoSchema } from './branches';
import { deviceDtoSchema } from './devices';
import { areaDtoSchema, tableDtoSchema } from './floor';
import { branchDtoSchema, tenantDtoSchema } from './settings';
import { staffDtoSchema } from './staff';

// ═════════════════════════════ Pull (M1.3) — ARCHITECTURE §5.1/§5.2 ═════════════════════════════

/** Cursor format 'v1:<seq>'. Opaque to clients: store it, send it back, never parse it. */
export const PULL_CURSOR_PREFIX = 'v1:';

/** GET /sync/pull?cursor= (device token). */
export const pullQuerySchema = z.object({ cursor: z.string().max(64).optional() });
export type PullQuery = z.infer<typeof pullQuerySchema>;

/** Entity keys of a pull, in the order the client should apply them. Dexie REF stores use these names. */
export const PULL_ENTITY_KEYS = [
  'tenant',
  'branches',
  'devices',
  'users',
  'stations',
  'categories',
  'items',
  'modifierGroups',
  'modifiers',
  'itemModifierGroups',
  'areas',
  'tables',
] as const;
export type PullEntityKey = (typeof PULL_ENTITY_KEYS)[number];

/** Live rows (deleted_at IS NULL) changed since the cursor, incl. inactive ones (isActive=false). */
export const pullEntitiesSchema = z.object({
  /** 0 or 1 row. */
  tenant: z.array(tenantDtoSchema).max(1),
  /** The device's branch only. */
  branches: z.array(branchDtoSchema),
  /** The device's own row only. */
  devices: z.array(deviceDtoSchema),
  /** branchId null or = device branch. Clients show PIN tiles for isActive && pinHash !== null. */
  users: z.array(staffDtoSchema),
  stations: z.array(stationDtoSchema),
  /** M13 (#147): + `availableInBranch` for the device's branch (see pullCategoryDtoSchema). */
  categories: z.array(pullCategoryDtoSchema),
  /** M13 (#147): + `availableInBranch` for the device's branch (see pullItemDtoSchema). */
  items: z.array(pullItemDtoSchema),
  modifierGroups: z.array(modifierGroupDtoSchema),
  modifiers: z.array(modifierDtoSchema),
  itemModifierGroups: z.array(itemModifierGroupDtoSchema),
  /** Device branch only. */
  areas: z.array(areaDtoSchema),
  /** Device branch only. */
  tables: z.array(tableDtoSchema),
});
export type PullEntities = z.infer<typeof pullEntitiesSchema>;

const ids = z.array(z.string()).optional();
/**
 * Ids to delete locally. A key may be omitted when empty. Always empty when `reset` is true.
 * users also lists users changed since the cursor whose branchId moved to another branch.
 */
export const pullTombstonesSchema = z.object({
  tenant: ids,
  branches: ids,
  devices: ids,
  users: ids,
  stations: ids,
  categories: ids,
  items: ids,
  modifierGroups: ids,
  modifiers: ids,
  itemModifierGroups: ids,
  areas: ids,
  tables: ids,
});
export type PullTombstones = z.infer<typeof pullTombstonesSchema>;

export const pullResponseSchema = z.object({
  /** 'v1:<upTo>'. Store it only after the local Dexie transaction commits. */
  cursor: z.string(),
  /** true → clear every REF store, then apply `entities` (a full snapshot). */
  reset: z.boolean(),
  serverTime: z.string(),
  entities: pullEntitiesSchema,
  tombstones: pullTombstonesSchema,
});
export type PullResponse = z.infer<typeof pullResponseSchema>;

// ═════════════════════════════ Push (M2.3) — ARCHITECTURE §5.3/§5.4 ═════════════════════════════
// Two levels of validation:
//  1. pushRequestSchema validates only the envelope (opId, entity, action, clientTs). A bad
//     envelope or duplicate opIds → whole request 400 VALIDATION_FAILED (a client bug).
//  2. The server validates EACH op with syncOpSchema; a failure rejects that op only
//     (VALIDATION_FAILED / UNKNOWN_OP), so one bad op can never block the rest of the outbox.

/** Max ops per push request (body limit 1 MiB). */
export const PUSH_MAX_OPS = 50;
export const PUSH_BODY_LIMIT_BYTES = 1_048_576;

export const SYNC_ENTITIES = ['shift', 'cash_movement', 'order'] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];
/** Action values are globally unique, so `action` alone discriminates; `entity` must match. */
export const SYNC_OP_KINDS = [
  { entity: 'shift', action: 'open' },
  { entity: 'shift', action: 'close' },
  { entity: 'cash_movement', action: 'create' },
  { entity: 'order', action: 'upsert' },
  { entity: 'order', action: 'settle' },
  { entity: 'order', action: 'refund' },
] as const;
export type SyncAction = (typeof SYNC_OP_KINDS)[number]['action'];

// ───────────────────────────── payloads ─────────────────────────────

/** shift.open (M2). Server: insert status 'open', version 1, created_at = openedAt. */
export const shiftOpenPayloadSchema = z.object({
  id: uuidSchema,
  businessDate: businessDateSchema,
  openedBy: uuidSchema,
  openedAt: isoDateTimeSchema,
  openingFloat: halalasSchema.max(MAX_OPENING_FLOAT),
});
export type ShiftOpenPayload = z.infer<typeof shiftOpenPayloadSchema>;

/**
 * shift.close (M3, ARCHITECTURE §12.4). `version` = the shift's new version (2). The device
 * computed `zSummary` with shared computeShiftReport (kind 'z') at close; expectedCash,
 * countedCash, variance, closedBy, closedAt and closeApprovedBy must equal the report's.
 * closeApprovedBy is required iff variance ≠ 0 (manager PIN, user decision 2026-11-19).
 */
export const shiftClosePayloadSchema = z
  .object({
    id: uuidSchema,
    closedBy: uuidSchema,
    closedAt: isoDateTimeSchema,
    expectedCash: signedHalalasSchema,
    countedCash: halalasSchema,
    variance: signedHalalasSchema,
    closeApprovedBy: uuidSchema.nullable(),
    zSummary: shiftReportSchema,
    version: z.number().int().min(2),
  })
  .superRefine((p, ctx) => {
    const fail = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', message, path });
    if (p.variance !== p.countedCash - p.expectedCash) fail(['variance'], 'variance_mismatch');
    if ((p.variance !== 0) !== (p.closeApprovedBy !== null))
      fail(['closeApprovedBy'], 'close_approval_iff_variance');
    const rep = p.zSummary;
    if (rep.kind !== 'z') fail(['zSummary', 'kind'], 'must_be_z');
    if (rep.shiftId !== p.id) fail(['zSummary', 'shiftId'], 'shift_mismatch');
    if (rep.closedBy?.id !== p.closedBy) fail(['zSummary', 'closedBy'], 'closed_by_mismatch');
    if (rep.closedAt !== p.closedAt) fail(['zSummary', 'closedAt'], 'closed_at_mismatch');
    if ((rep.closeApprovedBy?.id ?? null) !== p.closeApprovedBy)
      fail(['zSummary', 'closeApprovedBy'], 'close_approved_by_mismatch');
    if (rep.cash.expected !== p.expectedCash)
      fail(['zSummary', 'cash', 'expected'], 'cash_mismatch');
    if (rep.cash.counted !== p.countedCash) fail(['zSummary', 'cash', 'counted'], 'cash_mismatch');
    if (rep.cash.variance !== p.variance) fail(['zSummary', 'cash', 'variance'], 'cash_mismatch');
  });
export type ShiftClosePayload = z.infer<typeof shiftClosePayloadSchema>;

/**
 * cash_movement.create (M3, ARCHITECTURE §12.4): the CashMovementDto minus branchId/deviceId
 * (taken from the token). approvedBy required iff type 'out'.
 */
export const cashMovementCreatePayloadSchema = cashMovementDtoObject
  .omit({ branchId: true, deviceId: true })
  .superRefine((m, ctx) => refineCashMovement(m, ctx));
export type CashMovementCreatePayload = z.infer<typeof cashMovementCreatePayloadSchema>;

/**
 * order.upsert: the full aggregate. status ∈ UPSERT_ORDER_STATUSES (create, edit, send, hold,
 * resume, bill, reopen, cancel). Applied only if order.version > stored version (else `stale`).
 */
export const orderUpsertPayloadSchema = z
  .object({ order: orderDtoSchema, lines: orderLinesSchema })
  .superRefine((p, ctx) => {
    refineOrderAggregate(p.order, p.lines, ctx);
    if (!(UPSERT_ORDER_STATUSES as readonly string[]).includes(p.order.status)) {
      ctx.addIssue({ code: 'custom', message: 'status_not_upsertable', path: ['order', 'status'] });
    }
  });
export type OrderUpsertPayload = z.infer<typeof orderUpsertPayloadSchema>;

type Issue = (path: PropertyKey[], message: string) => void;
type RowContext = { branchId: string; deviceId: string; shiftId: string; businessDate: string };
/** `row` must carry the same branch, device, shift and business date as `ref`. */
function sameContext(issue: Issue, ref: RowContext, row: RowContext, path: PropertyKey[]): void {
  if (row.branchId !== ref.branchId || row.deviceId !== ref.deviceId) {
    issue([...path, 'deviceId'], 'device_mismatch');
  }
  if (row.shiftId !== ref.shiftId) issue([...path, 'shiftId'], 'shift_mismatch');
  if (row.businessDate !== ref.businessDate)
    issue([...path, 'businessDate'], 'business_date_mismatch');
}
function checkPayments(
  issue: Issue,
  payments: readonly PaymentDto[],
  doc: InvoiceDto,
  kind: 'payment' | 'refund',
): void {
  let sum = 0;
  let cash = 0;
  payments.forEach((p, i) => {
    if (p.kind !== kind) issue(['payments', i, 'kind'], `kind_must_be_${kind}`);
    if (p.orderId !== doc.orderId) issue(['payments', i, 'orderId'], 'order_mismatch');
    if (p.invoiceId !== doc.id) issue(['payments', i, 'invoiceId'], 'invoice_mismatch');
    if (p.method === 'cash') cash += 1;
    sum += p.amount;
    sameContext(issue, doc, p, ['payments', i]);
  });
  if (kind === 'payment' && cash > 1) issue(['payments'], 'multiple_cash_payments');
  // total 0 (100 % discount) ⇒ no payment rows (amount > 0 CHECK); covered by the sum rule.
  if (sum !== doc.total) issue(['payments'], 'payments_ne_total');
}

/**
 * order.settle: the paid aggregate + its payments + the simplified invoice, applied atomically.
 * Same `order`/`lines` keys as order.upsert (the aggregate is flattened into the payload).
 */
export const orderSettlePayloadSchema = z
  .object({
    order: orderDtoSchema,
    lines: orderLinesSchema,
    payments: z.array(paymentDtoSchema).max(MAX_ORDER_PAYMENTS),
    invoice: invoiceDtoSchema,
  })
  .superRefine((p, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', message, path });
    refineOrderAggregate(p.order, p.lines, ctx);
    const { order: o, invoice: inv } = p;
    if (o.status !== 'paid') issue(['order', 'status'], 'status_must_be_paid');
    if (inv.type !== 'simplified') issue(['invoice', 'type'], 'type_must_be_simplified');
    if (inv.orderId !== o.id) issue(['invoice', 'orderId'], 'order_mismatch');
    sameContext(issue, o, inv, ['invoice']);
    const totals = ['grossTotal', 'discountTotal', 'total', 'vatTotal', 'netTotal'] as const;
    totals.forEach((k) => {
      if (inv[k] !== o[k]) issue(['invoice', k], 'invoice_total_ne_order');
    });
    checkPayments(issue, p.payments, inv, 'payment');
  });
export type OrderSettlePayload = z.infer<typeof orderSettlePayloadSchema>;

/**
 * order.refund (full refund only): the credit note + refund payments (mirroring the original
 * payments' methods and amounts). The approver is `invoice.approvedBy`. `orderVersion` = the
 * order's version after the refund (status 'refunded'). The credit note's shift/businessDate are
 * the CURRENT open shift's, which may differ from the order's.
 */
export const orderRefundPayloadSchema = z
  .object({
    orderId: uuidSchema,
    orderVersion: z.number().int().min(2),
    invoice: invoiceDtoSchema,
    payments: z.array(paymentDtoSchema).max(MAX_ORDER_PAYMENTS),
  })
  .superRefine((p, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', message, path });
    if (p.invoice.type !== 'credit_note') issue(['invoice', 'type'], 'type_must_be_credit_note');
    if (p.invoice.orderId !== p.orderId) issue(['invoice', 'orderId'], 'order_mismatch');
    checkPayments(issue, p.payments, p.invoice, 'refund');
  });
export type OrderRefundPayload = z.infer<typeof orderRefundPayloadSchema>;

// ───────────────────────────── ops ─────────────────────────────

const opBase = {
  /** UUIDv7 created with the outbox row; idempotency key (sync_ops PK with deviceId). */
  opId: uuidSchema,
  /** Device clock when the op was created. */
  clientTs: isoDateTimeSchema,
};

/** Strict per-op schema (server step 2). Build outbox rows as `SyncOp`. */
export const syncOpSchema = z.discriminatedUnion('action', [
  z.object({
    ...opBase,
    entity: z.literal('shift'),
    action: z.literal('open'),
    payload: shiftOpenPayloadSchema,
  }),
  z.object({
    ...opBase,
    entity: z.literal('shift'),
    action: z.literal('close'),
    payload: shiftClosePayloadSchema,
  }),
  z.object({
    ...opBase,
    entity: z.literal('cash_movement'),
    action: z.literal('create'),
    payload: cashMovementCreatePayloadSchema,
  }),
  z.object({
    ...opBase,
    entity: z.literal('order'),
    action: z.literal('upsert'),
    payload: orderUpsertPayloadSchema,
  }),
  z.object({
    ...opBase,
    entity: z.literal('order'),
    action: z.literal('settle'),
    payload: orderSettlePayloadSchema,
  }),
  z.object({
    ...opBase,
    entity: z.literal('order'),
    action: z.literal('refund'),
    payload: orderRefundPayloadSchema,
  }),
]);
export type SyncOp = z.infer<typeof syncOpSchema>;
/** The op type for one action, e.g. SyncOpOf<'settle'>['payload']. */
export type SyncOpOf<A extends SyncAction> = Extract<SyncOp, { action: A }>;

/** Loose envelope used by pushRequestSchema; the payload is validated per op. */
export const syncOpEnvelopeSchema = z.object({
  ...opBase,
  entity: z.string().min(1).max(40),
  action: z.string().min(1).max(40),
  payload: z.unknown(),
});
export type SyncOpEnvelope = z.infer<typeof syncOpEnvelopeSchema>;

/**
 * POST /sync/push (device token, type pos). deviceId must equal the token's device
 * (else 403 TENANT_MISMATCH). Ops are applied in array order; the client sends them in opId order.
 */
export const pushRequestSchema = z
  .object({
    deviceId: uuidSchema,
    ops: z.array(syncOpEnvelopeSchema).min(1).max(PUSH_MAX_OPS),
  })
  .refine((r) => new Set(r.ops.map((o) => o.opId)).size === r.ops.length, {
    message: 'duplicate_op_id',
    path: ['ops'],
  });
export type PushRequest = z.infer<typeof pushRequestSchema>;

export const OP_RESULT_STATUSES = [
  'applied', // written now
  'duplicate', // (deviceId, opId) already in sync_ops as applied/stale: nothing written
  'stale', // valid, but the server already has this or a newer version: nothing written
  'rejected', // permanent failure (error set); recorded, so a retry returns the same error
  'not_processed', // a transient error stopped the batch at or before this op: retry later
] as const;
export type OpResultStatus = (typeof OP_RESULT_STATUSES)[number];

/**
 * error.code of a `rejected` op (ARCHITECTURE §5.4 table). Typed as string on the wire so a new
 * server code never breaks an older client's parse.
 */
export const SYNC_OP_ERROR_CODES = [
  'VALIDATION_FAILED', // syncOpSchema failed (message carries the first issue path + message)
  'UNKNOWN_OP', // entity/action pair not in SYNC_OP_KINDS
  'DEVICE_MISMATCH', // payload branchId/deviceId ≠ token, or the order/shift belongs to another device
  'NOT_FOUND', // a referenced id (item, modifier, group, table, user, shift, order, invoice) is not in tenant/branch
  'USER_NOT_ALLOWED', // a user ref is in another branch, or approvedBy/discountApprovedBy is not an approver role
  'SHIFT_NOT_OPEN', // the referenced shift is closed (or not this device's)
  'SHIFT_ALREADY_OPEN', // shift.open while another shift of this device is open
  'INVALID_TRANSITION', // order status change the server refuses (§5.4)
  'TOTALS_MISMATCH', // shared orderAggregateIssues() found a computed field that does not recompute
  'INVOICE_CONFLICT', // (device, counter) or invoice number already used by another invoice id
  'INVOICE_NUMBER_MISMATCH', // invoiceNumber != formatInvoiceNumber(token device code, counter) (#82)
  'INTERNAL_OP_ERROR', // unexpected server exception while applying this op (details only in the server log) (#77)
] as const;
export type SyncOpErrorCode = (typeof SYNC_OP_ERROR_CODES)[number];

export const opResultSchema = z.object({
  opId: z.string(),
  status: z.enum(OP_RESULT_STATUSES),
  /** Present iff status = 'rejected'. */
  error: z.object({ code: z.string(), message: z.string() }).optional(),
  /** Present when status = 'stale' for a versioned entity (order, shift.close). */
  serverVersion: z.number().int().optional(),
});
export type OpResult = z.infer<typeof opResultSchema>;

/** One result per op, same order and length as the request's ops. */
export const pushResponseSchema = z.object({
  results: z.array(opResultSchema),
  serverTime: z.string(),
});
export type PushResponse = z.infer<typeof pushResponseSchema>;
