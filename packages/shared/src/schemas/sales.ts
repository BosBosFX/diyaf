import { z } from 'zod';
import {
  CASH_MOVEMENT_TYPES,
  DISCOUNT_TYPES,
  HASH_SCHEMES,
  INVOICE_TYPES,
  KITCHEN_STATUSES,
  ORDER_STATUSES,
  ORDER_TYPES,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  SHIFT_STATUSES,
  type DiscountType,
} from '../constants';
import {
  basisPointsSchema,
  businessDateSchema,
  halalasSchema,
  isoDateTimeSchema,
  uuidSchema,
} from './common';
import { shiftReportSchema } from './shift-report';

/*
 * Sales contracts (M2.0). ARCHITECTURE §2.2 (tables), §5.3 (push), §5.4 (sales rules).
 *
 * One DTO tier for device-owned (DEV) rows: the same shape is stored in Dexie, sent in push
 * payloads and returned by the read APIs. camelCase 1:1 with the §2.2 columns, minus tenantId,
 * updatedAt, deletedAt. Per-table notes:
 *  - branchId/deviceId are included; the server checks they equal the device token's (op
 *    rejected DEVICE_MISMATCH otherwise).
 *  - shifts: created_at = openedAt; invoices: created_at = issuedAt (no createdAt field).
 *  - order_lines / order_line_modifiers: no `version` (the order's version governs the
 *    aggregate; the server writes 1 and +1 on change). Modifiers have no createdAt
 *    (= the line's createdAt).
 *  - invoices.chainOk is server-only (read DTO `invoiceListItemSchema` in schemas/orders.ts).
 * Strings are NOT trimmed here (the device hashes exactly what it sends); forms validate input.
 * Every cross-field rule below is arithmetic/structural only. The full recompute check (VAT
 * rounding, discount allocation) is `orderAggregateIssues` in shared/order (M2.2).
 */

// ───────────────────────────── limits ─────────────────────────────

export const MAX_ORDER_LINES = 200;
export const MAX_LINE_QTY = 999;
export const MAX_LINE_MODIFIERS = 50;
export const MAX_MODIFIER_QTY = 99;
export const MAX_ORDER_PAYMENTS = 10;
export const MAX_GUESTS = 99;
/** 100,000.00 SAR. */
export const MAX_OPENING_FLOAT = 10_000_000;
export const NOTE_MAX = 200;
export const REASON_MAX = 200;
export const CUSTOMER_NAME_MAX = 80;
export const CUSTOMER_PHONE_MAX = 30;
export const PAYMENT_REFERENCE_MAX = 40;
/** '<deviceCode>-<counter zero-padded to ≥ 6>', e.g. 'P01-000042'. */
export const INVOICE_NUMBER_PATTERN = /^[A-Z][0-9]{2,}-[0-9]{6,}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Saudi mobile number, lenient: after removing spaces and dashes it must be
 * `05XXXXXXXX`, `5XXXXXXXX`, `9665XXXXXXXX`, `+9665XXXXXXXX` or `009665XXXXXXXX` (X = digit;
 * Latin digits only, the form converts Arabic-Indic digits first). Stored as typed.
 */
export const SAUDI_MOBILE_PATTERN = /^(?:\+966|00966|966|0)?5[0-9]{8}$/;
export function isSaudiMobile(value: string): boolean {
  return SAUDI_MOBILE_PATTERN.test(value.replace(/[\s-]/g, ''));
}

// ───────────────────────────── enums ─────────────────────────────

export const orderTypeSchema = z.enum(ORDER_TYPES);
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export const kitchenStatusSchema = z.enum(KITCHEN_STATUSES);
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export const paymentKindSchema = z.enum(PAYMENT_KINDS);
export const invoiceTypeSchema = z.enum(INVOICE_TYPES);
export const discountTypeSchema = z.enum(DISCOUNT_TYPES);
export const shiftStatusSchema = z.enum(SHIFT_STATUSES);
export const cashMovementTypeSchema = z.enum(CASH_MOVEMENT_TYPES);
export const hashSchemeSchema = z.enum(HASH_SCHEMES);

// ───────────────────────────── field helpers ─────────────────────────────

const id = uuidSchema;
const idOrNull = uuidSchema.nullable();
const ts = isoDateTimeSchema;
const tsOrNull = isoDateTimeSchema.nullable();
const money = halalasSchema;
const positiveMoney = halalasSchema.min(1);
/** Signed halalas (expected cash, variance). */
const signedMoney = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const str = (max: number) => z.string().min(1).max(max);
const strOrNull = (max: number) => str(max).nullable();
const snapshotName = str(80);
/** Discount value: bp (1..10000) when percent, halalas (≥ 1) when amount; checked per type. */
const discountValue = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable();
const base64 = (max: number) => z.string().min(4).max(max).regex(BASE64_PATTERN);

/** Minimal refinement context (compatible with zod's superRefine ctx). */
type Ctx = { addIssue: (issue: { code: 'custom'; message: string; path?: PropertyKey[] }) => void };
function fail(ctx: Ctx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: 'custom', message, path });
}

type DiscountFields = {
  discountType: DiscountType | null;
  discountValue: number | null;
  discountReason: string | null;
};
/** type null ⇔ value null; type set ⇔ reason set; percent ≤ 10000 bp. */
function refineDiscount(d: DiscountFields, ctx: Ctx, at: PropertyKey[] = []): void {
  if ((d.discountType === null) !== (d.discountValue === null)) {
    fail(ctx, [...at, 'discountValue'], 'discount_type_value_mismatch');
  }
  if ((d.discountType === null) !== (d.discountReason === null)) {
    fail(ctx, [...at, 'discountReason'], 'discount_reason_required');
  }
  if (d.discountType === 'percent' && d.discountValue !== null && d.discountValue > 10_000) {
    fail(ctx, [...at, 'discountValue'], 'percent_out_of_range');
  }
}

// ───────────────────────────── shifts ─────────────────────────────

const shiftShape = {
  id,
  branchId: id,
  deviceId: id,
  status: shiftStatusSchema,
  /** Asia/Riyadh date of openedAt (shared `businessDateOf`); every row of the shift uses it. */
  businessDate: businessDateSchema,
  openedBy: id,
  openedAt: ts,
  openingFloat: money.max(MAX_OPENING_FLOAT),
  closedBy: idOrNull,
  closedAt: tsOrNull,
  expectedCash: signedMoney.nullable(),
  countedCash: money.nullable(),
  /** counted − expected; may be negative. */
  variance: signedMoney.nullable(),
  /**
   * M3: approver (owner|admin|manager, manager PIN) of a close whose variance ≠ 0. Required iff
   * status 'closed' and variance ≠ 0; null otherwise (a balanced close needs no PIN).
   */
  closeApprovedBy: idOrNull,
  /** Z report snapshot (shared computeShiftReport, kind 'z'); set iff status 'closed'. */
  zSummary: shiftReportSchema.nullable(),
  /** 1 when opened, 2 after the close (cash movements do not bump it). */
  version: z.number().int().min(1),
};
/** Unrefined object (for `.omit`/`.extend` in read DTOs). Validate with `shiftDtoSchema`. */
export const shiftDtoObject = z.object(shiftShape);
/**
 * open ⇒ all close fields null; closed ⇒ all set (zSummary too), variance = counted − expected,
 * closeApprovedBy iff variance ≠ 0.
 */
export const shiftDtoSchema = shiftDtoObject.superRefine((s, ctx) => {
  const closeFields = [
    s.closedBy,
    s.closedAt,
    s.expectedCash,
    s.countedCash,
    s.variance,
    s.zSummary,
  ];
  if (s.status === 'open' && (closeFields.some((v) => v !== null) || s.closeApprovedBy !== null)) {
    fail(ctx, ['status'], 'open_shift_has_close_fields');
  }
  if (s.status === 'closed') {
    if (closeFields.some((v) => v === null)) fail(ctx, ['status'], 'closed_shift_missing_fields');
    else if (s.variance !== (s.countedCash ?? 0) - (s.expectedCash ?? 0)) {
      fail(ctx, ['variance'], 'variance_mismatch');
    }
    if ((s.variance !== null && s.variance !== 0) !== (s.closeApprovedBy !== null)) {
      fail(ctx, ['closeApprovedBy'], 'close_approval_iff_variance');
    }
  }
});
export type ShiftDto = z.infer<typeof shiftDtoSchema>;

// ───────────────────────────── cash movements (M3.3) ─────────────────────────────

/** Max single cash movement: 100,000.00 SAR (catches typos). */
export const MAX_CASH_MOVEMENT = 10_000_000;

/** Unrefined object (for `.omit` in the push payload). Validate with `cashMovementDtoSchema`. */
export const cashMovementDtoObject = z.object({
  id,
  branchId: id,
  deviceId: id,
  shiftId: id,
  /** The signed-in user who recorded it. */
  userId: id,
  type: cashMovementTypeSchema,
  amount: positiveMoney.max(MAX_CASH_MOVEMENT),
  reason: str(REASON_MAX),
  /**
   * M3: approver (owner|admin|manager, manager PIN; may equal userId) of a cash-out. Required iff
   * type 'out'; null for 'in' (user decision 2026-11-19).
   */
  approvedBy: idOrNull,
  /** The shift's businessDate. */
  businessDate: businessDateSchema,
  createdAt: ts,
});
/** type 'out' ⇔ approvedBy set. */
export function refineCashMovement(
  m: { type: 'in' | 'out'; approvedBy: string | null },
  ctx: Ctx,
): void {
  if ((m.type === 'out') !== (m.approvedBy !== null)) {
    fail(ctx, ['approvedBy'], 'approval_iff_cash_out');
  }
}
export const cashMovementDtoSchema = cashMovementDtoObject.superRefine((m, ctx) =>
  refineCashMovement(m, ctx),
);
export type CashMovementDto = z.infer<typeof cashMovementDtoSchema>;

// ───────────────────────────── orders ─────────────────────────────

const orderShape = {
  id,
  branchId: id,
  deviceId: id,
  shiftId: id,
  /** Per device, resets per shift (meta.ticketSeq). Shown as '<deviceCode>-<ticketNo>'. */
  ticketNo: z.number().int().min(1),
  type: orderTypeSchema,
  status: orderStatusSchema,
  tableId: idOrNull,
  guests: z.number().int().min(1).max(MAX_GUESTS).nullable(),
  customerName: strOrNull(CUSTOMER_NAME_MAX),
  customerPhone: strOrNull(CUSTOMER_PHONE_MAX),
  note: strOrNull(NOTE_MAX),
  createdBy: id,
  discountType: discountTypeSchema.nullable(),
  discountValue,
  discountReason: strOrNull(REASON_MAX),
  /** Approver (owner|admin|manager) when the order needed approval (shared requiresManagerApproval). */
  discountApprovedBy: idOrNull,
  /** Σ line gross (before any discount). */
  grossTotal: money,
  /** Σ (line discount + order discount share). */
  discountTotal: money,
  /** grossTotal − discountTotal = netTotal + vatTotal (VAT-inclusive, payable). */
  total: money,
  vatTotal: money,
  netTotal: money,
  /** First send to the kitchen. */
  sentAt: tsOrNull,
  billedAt: tsOrNull,
  paidAt: tsOrNull,
  cancelledAt: tsOrNull,
  cancelReason: strOrNull(REASON_MAX),
  /**
   * Approver (owner|admin|manager, manager PIN) of a cancel of an order that was ever sent to the
   * kitchen (order.sentAt set). Required iff status 'cancelled' and sentAt set; else null.
   */
  cancelApprovedBy: idOrNull,
  businessDate: businessDateSchema,
  createdAt: ts,
  /** +1 on every local mutation of the aggregate (§5.4). */
  version: z.number().int().min(1),
};
/** Unrefined object (for `.extend` in read DTOs). Validate with `orderDtoSchema`. */
export const orderDtoObject = z.object(orderShape);
type OrderFields = z.infer<typeof orderDtoObject>;

function refineOrder(o: OrderFields, ctx: Ctx, at: PropertyKey[] = []): void {
  const p = (k: string) => [...at, k];
  // order type
  if (o.type === 'dine_in' && o.tableId === null) fail(ctx, p('tableId'), 'table_required');
  if (o.type !== 'dine_in' && (o.tableId !== null || o.guests !== null)) {
    fail(ctx, p('tableId'), 'table_only_for_dine_in');
  }
  if (o.type === 'delivery' && (o.customerName === null || o.customerPhone === null)) {
    fail(ctx, p('customerPhone'), 'delivery_customer_required');
  }
  if (o.customerPhone !== null && !isSaudiMobile(o.customerPhone)) {
    fail(ctx, p('customerPhone'), 'invalid_saudi_mobile');
  }
  // discount
  refineDiscount(o, ctx, at);
  if (o.discountApprovedBy !== null && o.discountTotal === 0) {
    fail(ctx, p('discountApprovedBy'), 'approval_without_discount');
  }
  // totals
  if (o.discountTotal > o.grossTotal) fail(ctx, p('discountTotal'), 'discount_exceeds_gross');
  if (o.total !== o.grossTotal - o.discountTotal)
    fail(ctx, p('total'), 'total_ne_gross_minus_discount');
  if (o.total !== o.netTotal + o.vatTotal) fail(ctx, p('total'), 'total_ne_net_plus_vat');
  // status timestamps
  if ((o.status === 'cancelled') !== (o.cancelledAt !== null)) {
    fail(ctx, p('cancelledAt'), 'cancelled_at_mismatch');
  }
  if ((o.status === 'cancelled') !== (o.cancelReason !== null)) {
    fail(ctx, p('cancelReason'), 'cancel_reason_mismatch');
  }
  // cancel approval: only on cancelled orders; required once the order was sent to the kitchen
  if (o.cancelApprovedBy !== null && o.status !== 'cancelled') {
    fail(ctx, p('cancelApprovedBy'), 'cancel_approval_without_cancel');
  }
  if (o.status === 'cancelled' && o.sentAt !== null && o.cancelApprovedBy === null) {
    fail(ctx, p('cancelApprovedBy'), 'cancel_approval_required');
  }
  const settled = o.status === 'paid' || o.status === 'refunded';
  if (settled !== (o.paidAt !== null)) fail(ctx, p('paidAt'), 'paid_at_mismatch');
  if (o.status === 'billed' && o.billedAt === null) fail(ctx, p('billedAt'), 'billed_at_required');
}
export const orderDtoSchema = orderDtoObject.superRefine((o, ctx) => refineOrder(o, ctx));
export type OrderDto = z.infer<typeof orderDtoSchema>;

// ───────────────────────────── order lines + modifiers ─────────────────────────────

export const orderLineModifierDtoSchema = z.object({
  id,
  orderLineId: id,
  modifierId: id,
  groupId: id,
  nameAr: snapshotName,
  nameEn: snapshotName,
  /** VAT-inclusive snapshot of modifiers.price_delta. */
  priceDelta: money,
  /** The MVP UI always sends 1. */
  qty: z.number().int().min(1).max(MAX_MODIFIER_QTY),
});
export type OrderLineModifierDto = z.infer<typeof orderLineModifierDtoSchema>;

const orderLineShape = {
  id,
  branchId: id,
  orderId: id,
  /** 1-based, unique among the order's live lines; new lines take max(lineNo) + 1. */
  lineNo: z.number().int().min(1),
  itemId: id,
  nameAr: snapshotName,
  nameEn: snapshotName,
  /** Snapshot of items.station_id (no FK). */
  stationId: idOrNull,
  qty: z.number().int().min(1).max(MAX_LINE_QTY),
  /** Item price snapshot (VAT-inclusive). */
  unitPrice: money,
  /** Σ modifier priceDelta × modifier qty, per unit. */
  modifiersUnitTotal: money,
  /** (unitPrice + modifiersUnitTotal) × qty. */
  gross: money,
  discountType: discountTypeSchema.nullable(),
  discountValue,
  discountReason: strOrNull(REASON_MAX),
  lineDiscount: money,
  /** Share of the order discount (largest remainder on gross − lineDiscount). */
  orderDiscountShare: money,
  /** gross − lineDiscount − orderDiscountShare = net + vat. */
  total: money,
  vatRateBp: basisPointsSchema,
  vat: money,
  net: money,
  note: strOrNull(NOTE_MAX),
  /** Device writes 'pending' (sentAt null) or 'new' (sentAt set); the server owns the rest. */
  kitchenStatus: kitchenStatusSchema,
  sentAt: tsOrNull,
  /** Server/KDS-owned; devices copy what they receive and never change them. */
  preparingAt: tsOrNull,
  readyAt: tsOrNull,
  /**
   * M6 X2 (#130): KDS "Served" time. Server-owned like readyAt; set only while kitchenStatus is
   * 'ready'. OPTIONAL on the wire (absent ≡ null) so Dexie rows and payloads from before M6 still
   * parse; the server ignores it on push (§5.3 step 4) and returns it on reads.
   */
  servedAt: tsOrNull.optional(),
  createdAt: ts,
};
export const orderLineDtoObject = z.object(orderLineShape);
type OrderLineFields = z.infer<typeof orderLineDtoObject>;

function refineLine(l: OrderLineFields, ctx: Ctx, at: PropertyKey[] = []): void {
  const p = (k: string) => [...at, k];
  refineDiscount(l, ctx, at);
  if (l.discountType === null && l.lineDiscount !== 0)
    fail(ctx, p('lineDiscount'), 'discount_without_type');
  if (l.gross !== (l.unitPrice + l.modifiersUnitTotal) * l.qty)
    fail(ctx, p('gross'), 'gross_mismatch');
  if (l.lineDiscount + l.orderDiscountShare > l.gross)
    fail(ctx, p('lineDiscount'), 'discount_exceeds_gross');
  if (l.total !== l.gross - l.lineDiscount - l.orderDiscountShare)
    fail(ctx, p('total'), 'total_mismatch');
  if (l.total !== l.net + l.vat) fail(ctx, p('total'), 'total_ne_net_plus_vat');
  if ((l.kitchenStatus === 'pending') !== (l.sentAt === null)) {
    fail(ctx, p('kitchenStatus'), 'kitchen_status_sent_at_mismatch');
  }
  if (l.servedAt != null && l.kitchenStatus !== 'ready') {
    fail(ctx, p('servedAt'), 'served_not_ready');
  }
}
export const orderLineDtoSchema = orderLineDtoObject.superRefine((l, ctx) => refineLine(l, ctx));
export type OrderLineDto = z.infer<typeof orderLineDtoSchema>;

/** A line with its modifiers (how lines travel in aggregates and live in Dexie `orderLines`). */
export const orderLineWithModifiersSchema = z
  .object({
    ...orderLineShape,
    modifiers: z.array(orderLineModifierDtoSchema).max(MAX_LINE_MODIFIERS),
  })
  .superRefine((l, ctx) => {
    refineLine(l, ctx);
    const seen = new Set<string>();
    let unitTotal = 0;
    l.modifiers.forEach((m, i) => {
      if (m.orderLineId !== l.id)
        fail(ctx, ['modifiers', i, 'orderLineId'], 'modifier_line_mismatch');
      if (seen.has(m.modifierId)) fail(ctx, ['modifiers', i, 'modifierId'], 'duplicate_modifier');
      seen.add(m.modifierId);
      unitTotal += m.priceDelta * m.qty;
    });
    if (unitTotal !== l.modifiersUnitTotal)
      fail(ctx, ['modifiersUnitTotal'], 'modifiers_total_mismatch');
  });
export type OrderLineWithModifiers = z.infer<typeof orderLineWithModifiersSchema>;

/**
 * Aggregate invariants shared by orderAggregateSchema and the order push payloads (schemas/sync.ts).
 * Lines: same order/branch, unique ids, unique lineNo, unique modifier ids; order totals = Σ lines;
 * no order discount ⇒ no shares; a sent line ⇒ order.sentAt set.
 */
export function refineOrderAggregate(
  order: OrderFields,
  lines: readonly OrderLineWithModifiers[],
  ctx: Ctx,
  at: { order: PropertyKey[]; lines: PropertyKey[] } = { order: ['order'], lines: ['lines'] },
): void {
  const lineIds = new Set<string>();
  const lineNos = new Set<number>();
  const modIds = new Set<string>();
  const sum = { gross: 0, discount: 0, net: 0, vat: 0, total: 0, shares: 0 };
  let anySent = false;
  lines.forEach((l, i) => {
    const lp = (k: string) => [...at.lines, i, k];
    if (l.orderId !== order.id) fail(ctx, lp('orderId'), 'line_order_mismatch');
    if (l.branchId !== order.branchId) fail(ctx, lp('branchId'), 'line_branch_mismatch');
    if (lineIds.has(l.id)) fail(ctx, lp('id'), 'duplicate_line_id');
    if (lineNos.has(l.lineNo)) fail(ctx, lp('lineNo'), 'duplicate_line_no');
    lineIds.add(l.id);
    lineNos.add(l.lineNo);
    l.modifiers.forEach((m, j) => {
      if (modIds.has(m.id))
        fail(ctx, [...at.lines, i, 'modifiers', j, 'id'], 'duplicate_modifier_id');
      modIds.add(m.id);
    });
    sum.gross += l.gross;
    sum.discount += l.lineDiscount + l.orderDiscountShare;
    sum.net += l.net;
    sum.vat += l.vat;
    sum.total += l.total;
    sum.shares += l.orderDiscountShare;
    if (l.sentAt !== null) anySent = true;
  });
  const op = (k: string) => [...at.order, k];
  if (order.grossTotal !== sum.gross) fail(ctx, op('grossTotal'), 'gross_total_ne_sum');
  if (order.discountTotal !== sum.discount) fail(ctx, op('discountTotal'), 'discount_total_ne_sum');
  if (order.netTotal !== sum.net) fail(ctx, op('netTotal'), 'net_total_ne_sum');
  if (order.vatTotal !== sum.vat) fail(ctx, op('vatTotal'), 'vat_total_ne_sum');
  if (order.total !== sum.total) fail(ctx, op('total'), 'total_ne_sum');
  if (order.discountType === null && sum.shares !== 0)
    fail(ctx, op('discountType'), 'shares_without_order_discount');
  if (anySent && order.sentAt === null) fail(ctx, op('sentAt'), 'sent_at_required');
}

/** Lines array as carried by aggregates and payloads: 1..MAX_ORDER_LINES. */
export const orderLinesSchema = z.array(orderLineWithModifiersSchema).min(1).max(MAX_ORDER_LINES);

/** Order + its live lines (with modifiers). Pushed by order.upsert, returned by GET /orders/open. */
export const orderAggregateSchema = z
  .object({ order: orderDtoSchema, lines: orderLinesSchema })
  .superRefine((a, ctx) => refineOrderAggregate(a.order, a.lines, ctx));
export type OrderAggregate = z.infer<typeof orderAggregateSchema>;

// ───────────────────────────── payments ─────────────────────────────

export const paymentDtoObject = z.object({
  id,
  branchId: id,
  deviceId: id,
  shiftId: id,
  orderId: id,
  /** The simplified invoice (kind payment) or the credit note (kind refund) it belongs to. */
  invoiceId: id,
  kind: paymentKindSchema,
  method: paymentMethodSchema,
  /** Amount applied to the order (> 0; refunds are positive too). */
  amount: positiveMoney,
  /** Cash payments only: cash handed over; tendered = amount + changeGiven. */
  tendered: money.nullable(),
  changeGiven: money.nullable(),
  /** Card approval code / last 4 digits (optional, card only). */
  reference: strOrNull(PAYMENT_REFERENCE_MAX),
  receivedBy: id,
  businessDate: businessDateSchema,
  createdAt: ts,
});
export const paymentDtoSchema = paymentDtoObject.superRefine((p, ctx) => {
  const cashPayment = p.kind === 'payment' && p.method === 'cash';
  if (cashPayment) {
    if (p.tendered === null || p.changeGiven === null)
      fail(ctx, ['tendered'], 'cash_tendered_required');
    else if (p.tendered !== p.amount + p.changeGiven) fail(ctx, ['changeGiven'], 'change_mismatch');
  } else if (p.tendered !== null || p.changeGiven !== null) {
    fail(ctx, ['tendered'], 'tendered_only_for_cash_payments');
  }
  if (p.method === 'cash' && p.reference !== null)
    fail(ctx, ['reference'], 'reference_only_for_card');
});
export type PaymentDto = z.infer<typeof paymentDtoSchema>;

// ───────────────────────────── invoices ─────────────────────────────

const invoiceShape = {
  /** The ZATCA invoice UUID (UUIDv7 from the device). */
  id,
  branchId: id,
  deviceId: id,
  /** The shift open on the device when the document was issued (credit note: the current shift). */
  shiftId: id,
  orderId: id,
  type: invoiceTypeSchema,
  originalInvoiceId: idOrNull,
  creditReason: strOrNull(REASON_MAX),
  /** Credit notes: the approver (owner|admin|manager) who entered their PIN. Null for invoices. */
  approvedBy: idOrNull,
  /** ICV: per device, shared by both types, starts at 1, no gaps on a healthy device. */
  counter: z.number().int().min(1),
  invoiceNumber: z.string().regex(INVOICE_NUMBER_PATTERN),
  /** Device clock, whole seconds UTC ('YYYY-MM-DDTHH:mm:ssZ'); encoded in QR tag 3 and the hash. */
  issuedAt: ts,
  businessDate: businessDateSchema,
  /** tenant.nameAr snapshot (QR tag 1). */
  sellerName: str(200),
  /** tenant.vatNumber snapshot (QR tag 2). */
  sellerVatNumber: z.string().regex(/^3[0-9]{13}3$/),
  /** Copies of the order totals (credit notes: the original's, positive). */
  grossTotal: money,
  discountTotal: money,
  total: money,
  vatTotal: money,
  netTotal: money,
  /** PIH: the device chain's lastHash before this document (DEFAULT_PIH for counter 1). */
  previousHash: base64(200),
  /** base64(SHA-256(canonical json-v1 payload)), ARCHITECTURE §9.1. */
  hash: base64(200),
  hashScheme: hashSchemeSchema,
  /** ZATCA Phase 1 TLV (tags 1–5), base64. */
  qrBase64: base64(1000),
  receivedBy: id,
};
export const invoiceDtoObject = z.object(invoiceShape);
type InvoiceFields = z.infer<typeof invoiceDtoObject>;
function refineInvoice(v: InvoiceFields, ctx: Ctx, at: PropertyKey[] = []): void {
  const p = (k: string) => [...at, k];
  const credit = v.type === 'credit_note';
  if (credit !== (v.originalInvoiceId !== null))
    fail(ctx, p('originalInvoiceId'), 'original_invoice_mismatch');
  if (credit !== (v.creditReason !== null)) fail(ctx, p('creditReason'), 'credit_reason_mismatch');
  if (credit !== (v.approvedBy !== null)) fail(ctx, p('approvedBy'), 'approved_by_mismatch');
  if (v.originalInvoiceId !== null && v.originalInvoiceId === v.id) {
    fail(ctx, p('originalInvoiceId'), 'self_reference');
  }
  if (!v.invoiceNumber.endsWith(`-${String(v.counter).padStart(6, '0')}`)) {
    fail(ctx, p('invoiceNumber'), 'number_counter_mismatch');
  }
  if (v.discountTotal > v.grossTotal) fail(ctx, p('discountTotal'), 'discount_exceeds_gross');
  if (v.total !== v.grossTotal - v.discountTotal)
    fail(ctx, p('total'), 'total_ne_gross_minus_discount');
  if (v.total !== v.netTotal + v.vatTotal) fail(ctx, p('total'), 'total_ne_net_plus_vat');
}
export const invoiceDtoSchema = invoiceDtoObject.superRefine((v, ctx) => refineInvoice(v, ctx));
export type InvoiceDto = z.infer<typeof invoiceDtoSchema>;
