import bcrypt from 'bcryptjs';
import {
  ACTIVE_ORDER_STATUSES,
  APPROVER_ROLES,
  DEFAULT_PIH,
  DEFAULT_TIMEZONE,
  MAX_OPENING_FLOAT,
  REASON_MAX,
  buildReceiptModel,
  businessDateOf,
  canTransition,
  isActiveOrderStatus,
  isOrderEditable,
  isSaudiMobile,
  issueInvoice,
  newId,
  nextTicketSeq,
  planPayments,
  planRefundPayments,
  recomputeOrder,
  requiresManagerApproval,
} from '@diyaf/shared';
import type {
  Halalas,
  InvoiceChainState,
  InvoiceDto,
  IssueInvoiceInput,
  OrderAggregate,
  OrderBase,
  OrderDto,
  OrderHeaderDraft,
  OrderLineDraft,
  OrderLineWithModifiers,
  PaymentDto,
  ReceiptModel,
  ShiftDto,
  StaffDto,
  TenantDto,
  TenderInput,
  TicketSeqState,
} from '@diyaf/shared';
import { db, type DeviceInfo } from '../dexie';
import { SALE_ACTIONS, enqueueOp } from '../../sync/outbox';
import { requestPush } from '../../sync/push';
import { trackRepoMutations } from './busy';

/*
 * Sales repository: the ONLY seam between the POS screens and local sales data (M2.0 contract,
 * ARCHITECTURE §5.4 and §11). Implemented by `offline-sync-engineer` in M2.3b.
 *
 * Ownership:
 *  - Screens (frontend-dev) never import `db`/Dexie for sales data and never write Dexie. They
 *    call salesRepo (mutations) and the hooks in ./sales-hooks.ts (reads).
 *  - This module never imports React components. It may import @diyaf/shared, ../dexie and
 *    ../../sync/* (to request a push after a commit).
 *  - All money math, invoice issuing and receipt building is in @diyaf/shared; this module only
 *    orchestrates and persists.
 *
 * Rules for every mutation:
 *  - Runs in ONE Dexie 'rw' transaction: read state, validate, write rows, enqueue the outbox op
 *    (§5.3) and update meta. Nothing async except Dexie inside the transaction (shared code is
 *    synchronous). After commit: request a push (debounced) and resolve.
 *  - Every mutation of an order sets order.version = stored.version + 1 and enqueues exactly one op
 *    (order.upsert / order.settle / order.refund) carrying that version. Pending, not-in-flight
 *    order.upsert ops of the same order MAY be coalesced (replace, same transaction).
 *  - `expectedVersion` guards against a stale screen (two tabs): stored.version ≠ expected →
 *    SalesError('STALE_ORDER'). null = create a new order (the draft id must not exist yet).
 *  - Only orders of THIS device's open shift exist locally as active orders (§5.4); other devices'
 *    orders are never written to Dexie.
 *  - Timestamps: device clock ISO (`new Date().toISOString()`); invoice issuedAt whole seconds.
 *  - Errors: throw SalesError with a code; the UI maps it to i18n `pos.errors.<code>`.
 *    OrderMathError from shared passes through unchanged.
 */

export const SALES_ERROR_CODES = [
  'DEVICE_NOT_BOUND', // no meta.device (not registered)
  'NO_OPEN_SHIFT', // a sale action without an open shift on this device
  'SHIFT_ALREADY_OPEN', // openShift while one is open
  'ORDER_NOT_FOUND',
  'STALE_ORDER', // expectedVersion ≠ stored version (reload the order)
  'INVALID_TRANSITION', // status change not allowed by ORDER_TRANSITIONS / not editable
  'EMPTY_ORDER', // persisting an order with no lines
  'TABLE_REQUIRED', // dine-in without a table
  'TABLE_OCCUPIED', // another active order of this device is on that table
  'CUSTOMER_REQUIRED', // delivery without customer name + phone
  'APPROVAL_REQUIRED', // requiresManagerApproval(...) and no valid discountApprovedBy
  'NOT_AN_APPROVER', // approvedBy / discountApprovedBy is not an active owner|admin|manager
  'PAYMENT_INCOMPLETE', // planPayments(...).complete is false
  'SELLER_VAT_MISSING', // tenant.vatNumber is null: invoices cannot be issued
  'ALREADY_REFUNDED',
  'REASON_REQUIRED', // cancel/refund/cash movement without a reason
  // M3 (shiftRepo, apps/web/src/db/repos/shifts.ts)
  'ACTIVE_ORDERS', // closeShift while open|held|billed orders exist (details: { count })
  'STALE_SHIFT', // closeShift: expected cash changed since the preview (re-preview)
  'INVALID_AMOUNT', // cash movement / counted cash not integer halalas in range
  'CASH_OUT_EXCEEDS_DRAWER', // cash-out larger than the current expected cash (details: { expected })
] as const;
export type SalesErrorCode = (typeof SALES_ERROR_CODES)[number];

export class SalesError extends Error {
  readonly code: SalesErrorCode;
  readonly details?: unknown;
  constructor(code: SalesErrorCode, message?: string, details?: unknown) {
    super(message ?? code);
    this.name = 'SalesError';
    this.code = code;
    this.details = details;
  }
}

// ───────────────────────────── inputs / outputs ─────────────────────────────

export interface OpenShiftInput {
  /** Halalas, 0..MAX_OPENING_FLOAT. */
  openingFloat: Halalas;
  /** The signed-in user (auth store). */
  userId: string;
}

/**
 * The cart's state, as passed to every persisting order action. `orderId` is the draft's UUIDv7,
 * created with newId() when the draft starts and kept when it is persisted.
 */
export interface SaveOrderInput {
  orderId: string;
  /** null = the draft was never persisted (create); else the version the cart loaded/last saved. */
  expectedVersion: number | null;
  header: OrderHeaderDraft;
  /** ≥ 1 line. Lines missing compared to the stored order are removed (soft-deleted server-side). */
  lines: OrderLineDraft[];
  /** The signed-in user: becomes createdBy on create. */
  userId: string;
}

export interface OrderRef {
  orderId: string;
  expectedVersion: number;
}

export interface CancelOrderInput extends OrderRef {
  reason: string;
  userId: string;
  /**
   * Required (verified with verifyApproverPin) when the order was ever sent to the kitchen
   * (order.sentAt set) → stored as order.cancelApprovedBy; must be null otherwise.
   * Missing when required → APPROVAL_REQUIRED; not an active approver → NOT_AN_APPROVER.
   */
  approvedBy: string | null;
}

export interface SettleOrderInput extends OrderRef {
  /** As entered on the payment screen; planned with shared planPayments(order.total, tenders). */
  tenders: TenderInput[];
  /** The signed-in user: payments.receivedBy and invoice.receivedBy. */
  userId: string;
}

export interface SettleResult {
  order: OrderAggregate;
  invoice: InvoiceDto;
  payments: PaymentDto[];
}

export interface RefundOrderInput extends OrderRef {
  /** Credit note reason (1..REASON_MAX). */
  reason: string;
  /** The approver whose PIN was verified with verifyApproverPin (may equal userId). */
  approvedBy: string;
  /** The signed-in user: refund payments' and the credit note's receivedBy. */
  userId: string;
}

export interface RefundResult {
  order: OrderAggregate;
  creditNote: InvoiceDto;
  payments: PaymentDto[];
}

/** An occupied dine-in table (free tables are absent from the map). */
export interface TableOccupancy {
  tableId: string;
  orderId: string;
  /** open|held → occupied; billed → awaiting_payment. */
  status: 'occupied' | 'awaiting_payment';
  ticketNo: number;
  total: Halalas;
  guests: number | null;
  /** order.createdAt. */
  since: string;
}

// ───────────────────────────── repository ─────────────────────────────

type OrderStatus = OrderDto['status'];
type PersistMode = 'save' | 'send' | 'hold' | 'bill';

/** @internal Shared with ./shifts.ts and ./kitchen.ts (same owner); not re-exported by ./index. */
export interface SalesCtx {
  device: DeviceInfo;
  tenant: TenantDto;
  branchId: string;
}

/** @internal */
export const nowIso = () => new Date().toISOString();

/**
 * @internal Every store a sales mutation may touch: one rw transaction, so mutations serialise.
 */
export function salesTables() {
  return [
    db.orders,
    db.orderLines,
    db.shifts,
    db.payments,
    db.invoices,
    db.meta,
    db.outbox,
    db.tenant,
    db.branches,
    db.devices,
    db.users,
  ];
}

/** @internal */
export async function readDevice(): Promise<DeviceInfo | undefined> {
  return (await db.meta.get('device'))?.value as DeviceInfo | undefined;
}

/** @internal */
export async function loadCtx(): Promise<SalesCtx> {
  const device = await readDevice();
  if (!device) throw new SalesError('DEVICE_NOT_BOUND');
  const [tenant, branch, deviceRow] = await Promise.all([
    db.tenant.toCollection().first(),
    db.branches.toCollection().first(),
    db.devices.get(device.id),
  ]);
  const branchId = deviceRow?.branchId ?? branch?.id;
  if (!tenant || !branchId) {
    throw new SalesError('DEVICE_NOT_BOUND', 'Reference data has not been pulled yet');
  }
  return { device, tenant, branchId };
}

/** @internal */
export async function findOpenShift(deviceId: string | undefined): Promise<ShiftDto | undefined> {
  return db.shifts
    .where('status')
    .equals('open')
    .filter((s) => deviceId === undefined || s.deviceId === deviceId)
    .first();
}

/** @internal */
export async function requireOpenShift(ctx: SalesCtx): Promise<ShiftDto> {
  const shift = await findOpenShift(ctx.device.id);
  if (!shift) throw new SalesError('NO_OPEN_SHIFT');
  return shift;
}

async function readAggregate(orderId: string): Promise<OrderAggregate | undefined> {
  const order = await db.orders.get(orderId);
  if (!order) return undefined;
  const lines = await db.orderLines.where('orderId').equals(orderId).toArray();
  lines.sort((a, b) => a.lineNo - b.lineNo);
  return { order, lines };
}

async function readAggregates(orders: OrderDto[]): Promise<OrderAggregate[]> {
  if (!orders.length) return [];
  const lines = await db.orderLines
    .where('orderId')
    .anyOf(orders.map((o) => o.id))
    .toArray();
  const byOrder = new Map<string, OrderLineWithModifiers[]>();
  for (const l of lines) {
    const list = byOrder.get(l.orderId) ?? [];
    list.push(l);
    byOrder.set(l.orderId, list);
  }
  return orders.map((order) => ({
    order,
    lines: (byOrder.get(order.id) ?? []).sort((a, b) => a.lineNo - b.lineNo),
  }));
}

/** Loads the order for a mutation and checks the screen's version (two tabs, stale screen). */
async function loadForUpdate(ref: OrderRef): Promise<OrderAggregate> {
  const agg = await readAggregate(ref.orderId);
  if (!agg) throw new SalesError('ORDER_NOT_FOUND');
  if (agg.order.version !== ref.expectedVersion) {
    throw new SalesError('STALE_ORDER', undefined, { storedVersion: agg.order.version });
  }
  return agg;
}

function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new SalesError('INVALID_TRANSITION', `${from} → ${to}`, { from, to });
  }
}

const blankToNull = (s: string | null | undefined): string | null =>
  typeof s === 'string' && s.trim() !== '' ? s : null;

/** Order-type rules (decision #59). Returns the header to persist. */
function normaliseHeader(h: OrderHeaderDraft): OrderHeaderDraft {
  const out: OrderHeaderDraft = {
    ...h,
    customerName: blankToNull(h.customerName),
    customerPhone: blankToNull(h.customerPhone),
    note: blankToNull(h.note),
    discountReason: blankToNull(h.discountReason),
  };
  if (out.type === 'dine_in') {
    if (!out.tableId) throw new SalesError('TABLE_REQUIRED');
  } else {
    out.tableId = null;
    out.guests = null;
  }
  if (out.type === 'delivery' && (!out.customerName || !out.customerPhone)) {
    throw new SalesError('CUSTOMER_REQUIRED');
  }
  if (out.customerPhone !== null && !isSaudiMobile(out.customerPhone)) {
    throw new SalesError('CUSTOMER_REQUIRED', 'Invalid Saudi mobile number', {
      field: 'customerPhone',
      reason: 'invalid_saudi_mobile',
    });
  }
  return out;
}

async function assertTableFree(tableId: string | null, orderId: string): Promise<void> {
  if (!tableId) return;
  const other = await db.orders
    .where('tableId')
    .equals(tableId)
    .filter((o) => o.id !== orderId && isActiveOrderStatus(o.status))
    .first();
  if (other) throw new SalesError('TABLE_OCCUPIED', undefined, { orderId: other.id });
}

/** @internal */
export async function isApprover(
  userId: string,
  opts: { requireActive: boolean },
): Promise<boolean> {
  const u = await db.users.get(userId);
  if (!u) return false;
  if (opts.requireActive && !u.isActive) return false;
  return (APPROVER_ROLES as readonly string[]).includes(u.role);
}

/**
 * The discount approval rule (§5.4.6) on a computed order. Returns the order with
 * discountApprovedBy cleared when there is no discount at all (the schema forbids it).
 */
async function checkDiscountApproval(
  order: OrderDto,
  tenant: TenantDto,
  opts: { requireActive: boolean },
): Promise<OrderDto> {
  if (order.discountTotal === 0) return { ...order, discountApprovedBy: null };
  if (order.discountApprovedBy) {
    if (!(await isApprover(order.discountApprovedBy, opts)))
      throw new SalesError('NOT_AN_APPROVER');
    return order;
  }
  if (requiresManagerApproval(order, tenant.discountApprovalBp)) {
    throw new SalesError('APPROVAL_REQUIRED');
  }
  return order;
}

function sameModifiers(a: OrderLineDraft['modifiers'], b: OrderLineDraft['modifiers']): boolean {
  if (a.length !== b.length) return false;
  const key = (m: OrderLineDraft['modifiers'][number]) => `${m.modifierId}:${m.qty}`;
  const sa = a.map(key).sort();
  const sb = b.map(key).sort();
  return sa.every((k, i) => k === sb[i]);
}

/**
 * Lines to persist: kitchen fields come from the stored line (the device never invents a sent
 * state); a sent line cannot change item, qty, price, modifiers or note (§5.4.4).
 */
function mergeLines(
  drafts: readonly OrderLineDraft[],
  stored: readonly OrderLineWithModifiers[],
): OrderLineDraft[] {
  const prevById = new Map(stored.map((l) => [l.id, l]));
  return drafts.map((l) => {
    const prev = prevById.get(l.id);
    if (prev && prev.sentAt !== null) {
      const changed =
        prev.itemId !== l.itemId ||
        prev.qty !== l.qty ||
        prev.unitPrice !== l.unitPrice ||
        (prev.note ?? null) !== (blankToNull(l.note) ?? null) ||
        !sameModifiers(prev.modifiers, l.modifiers);
      if (changed) {
        throw new SalesError('INVALID_TRANSITION', 'A line sent to the kitchen cannot be edited', {
          lineId: l.id,
        });
      }
      const { servedAt: _draftServedAt, ...rest } = l;
      return {
        ...rest,
        note: prev.note,
        createdAt: prev.createdAt,
        kitchenStatus: prev.kitchenStatus,
        sentAt: prev.sentAt,
        preparingAt: prev.preparingAt,
        readyAt: prev.readyAt,
        // M6 X2 (#130): server-owned like readyAt; absent ≡ null (rows from before M6).
        ...(prev.servedAt != null ? { servedAt: prev.servedAt } : {}),
      };
    }
    const { servedAt: _unsentServedAt, ...rest } = l;
    return {
      ...rest,
      note: blankToNull(l.note),
      discountReason: blankToNull(l.discountReason),
      createdAt: prev?.createdAt ?? l.createdAt,
      kitchenStatus: 'pending',
      sentAt: null,
      preparingAt: null,
      readyAt: null,
    };
  });
}

/** Marks every pending line as sent (kitchenStatus 'new'). Returns whether any line changed. */
function sendPending<L extends { kitchenStatus: string; sentAt: string | null }>(
  lines: L[],
  now: string,
): { lines: L[]; sent: boolean } {
  let sent = false;
  const out = lines.map((l) => {
    if (l.kitchenStatus !== 'pending') return l;
    sent = true;
    return { ...l, kitchenStatus: 'new', sentAt: now };
  });
  return { lines: out, sent };
}

/** Writes the aggregate (lines diffed) and enqueues one coalescible order.upsert. */
async function writeUpsert(agg: OrderAggregate, removedLineIds: string[]): Promise<void> {
  await db.orders.put(agg.order);
  if (removedLineIds.length) await db.orderLines.bulkDelete(removedLineIds);
  await db.orderLines.bulkPut(agg.lines);
  await enqueueOp(
    { entity: 'order', action: 'upsert', payload: { order: agg.order, lines: agg.lines } },
    { coalesceOrderId: agg.order.id },
  );
}

/** The shared persist path of saveOrder / sendToKitchen / holdOrder / billOrder. */
async function persistOrder(input: SaveOrderInput, mode: PersistMode): Promise<OrderAggregate> {
  const result = await db.transaction('rw', salesTables(), async () => {
    const ctx = await loadCtx();
    const shift = await requireOpenShift(ctx);
    const now = nowIso();
    const stored = await readAggregate(input.orderId);

    let ticketNo: number;
    let ticketSeq: TicketSeqState | null = null;
    if (input.expectedVersion === null) {
      if (stored) throw new SalesError('STALE_ORDER', 'The draft id already exists');
      ticketSeq = nextTicketSeq(
        (await db.meta.get('ticketSeq'))?.value as TicketSeqState,
        shift.id,
      );
      ticketNo = ticketSeq.last;
    } else {
      if (!stored) throw new SalesError('ORDER_NOT_FOUND');
      if (stored.order.version !== input.expectedVersion) {
        throw new SalesError('STALE_ORDER', undefined, { storedVersion: stored.order.version });
      }
      if (!isOrderEditable(stored.order.status)) {
        throw new SalesError('INVALID_TRANSITION', `${stored.order.status} is not editable`, {
          from: stored.order.status,
        });
      }
      ticketNo = stored.order.ticketNo;
    }
    const status: OrderStatus = mode === 'hold' ? 'held' : mode === 'bill' ? 'billed' : 'open';
    if (stored && status !== 'open') assertTransition(stored.order.status, status);

    if (input.lines.length === 0) throw new SalesError('EMPTY_ORDER');
    const header = normaliseHeader(input.header);
    await assertTableFree(header.tableId, input.orderId);

    let lines = mergeLines(input.lines, stored?.lines ?? []);
    let sentAt = stored?.order.sentAt ?? null;
    if (mode === 'send') {
      const r = sendPending(lines, now);
      lines = r.lines;
      if (r.sent && sentAt === null) sentAt = now;
    }

    const base: OrderBase = {
      id: input.orderId,
      branchId: stored?.order.branchId ?? ctx.branchId,
      deviceId: stored?.order.deviceId ?? ctx.device.id,
      shiftId: stored?.order.shiftId ?? shift.id,
      ticketNo,
      type: header.type,
      status,
      tableId: header.tableId,
      guests: header.guests,
      customerName: header.customerName,
      customerPhone: header.customerPhone,
      note: header.note,
      createdBy: stored?.order.createdBy ?? input.userId,
      discountType: header.discountType,
      discountValue: header.discountValue,
      discountReason: header.discountReason,
      discountApprovedBy: header.discountApprovedBy,
      sentAt,
      billedAt: status === 'billed' ? now : null,
      paidAt: null,
      cancelledAt: null,
      cancelReason: null,
      cancelApprovedBy: null,
      businessDate: stored?.order.businessDate ?? shift.businessDate,
      createdAt: stored?.order.createdAt ?? now,
      version: (stored?.order.version ?? 0) + 1,
    };
    const computed = recomputeOrder(base, lines);
    const order = await checkDiscountApproval(computed.order, ctx.tenant, { requireActive: true });
    const agg: OrderAggregate = { order, lines: computed.lines };

    const keep = new Set(agg.lines.map((l) => l.id));
    const removed = (stored?.lines ?? []).filter((l) => !keep.has(l.id)).map((l) => l.id);
    await writeUpsert(agg, removed);
    if (ticketSeq) await db.meta.put({ key: 'ticketSeq', value: ticketSeq });
    return agg;
  });
  requestPush();
  return result;
}

/** A status-only change of a stored order (resume, reopen, cancel): one version bump, one op. */
async function changeStatus(
  ref: OrderRef,
  to: OrderStatus,
  patch: (o: OrderDto) => Promise<Partial<OrderDto>> | Partial<OrderDto>,
): Promise<OrderAggregate> {
  const result = await db.transaction('rw', salesTables(), async () => {
    const ctx = await loadCtx();
    await requireOpenShift(ctx);
    const stored = await loadForUpdate(ref);
    assertTransition(stored.order.status, to);
    const order: OrderDto = {
      ...stored.order,
      ...(await patch(stored.order)),
      status: to,
      version: stored.order.version + 1,
    };
    const agg = { order, lines: stored.lines };
    await writeUpsert(agg, []);
    return agg;
  });
  requestPush();
  return result;
}

function sellerOf(tenant: TenantDto): { name: string; vatNumber: string } {
  if (!tenant.vatNumber) throw new SalesError('SELLER_VAT_MISSING');
  return { name: tenant.nameAr, vatNumber: tenant.vatNumber };
}

async function readChain(): Promise<InvoiceChainState> {
  const chain = (await db.meta.get('invoiceChain'))?.value as InvoiceChainState | undefined;
  // A device registered before chains were handed out starts its own chain at counter 1.
  return chain ?? { lastCounter: 0, lastHash: DEFAULT_PIH };
}

/** Issues on the chain and verifies the result really is the next link (defence in depth). */
function issueNext(chain: InvoiceChainState, input: IssueInvoiceInput) {
  const res = issueInvoice(chain, input);
  if (
    res.invoice.counter !== chain.lastCounter + 1 ||
    res.invoice.previousHash !== chain.lastHash ||
    res.nextChainState.lastCounter !== res.invoice.counter ||
    res.nextChainState.lastHash !== res.invoice.hash
  ) {
    throw new Error('issueInvoice returned a document that does not extend the device chain');
  }
  return res;
}

/** @internal */
export function trimReason(reason: string): string {
  const r = reason.trim();
  if (!r) throw new SalesError('REASON_REQUIRED');
  return r.slice(0, REASON_MAX);
}

export const salesRepo = {
  // ── shifts ──

  /** This device's open shift, or undefined. */
  async getOpenShift(): Promise<ShiftDto | undefined> {
    const device = await readDevice();
    return findOpenShift(device?.id);
  },

  /**
   * Opens a shift (offline-capable). One transaction: no open shift may exist
   * (SHIFT_ALREADY_OPEN); id = newId(); openedAt = now; businessDate =
   * businessDateOf(openedAt, tenant.timezone); status 'open'; version 1; meta.ticketSeq =
   * { shiftId, last: 0 }; enqueue `shift.open` { id, businessDate, openedBy: userId, openedAt,
   * openingFloat }.
   */
  async openShift(input: OpenShiftInput): Promise<ShiftDto> {
    const float = input.openingFloat;
    if (!Number.isSafeInteger(float) || float < 0 || float > MAX_OPENING_FLOAT) {
      throw new RangeError(`openingFloat must be integer halalas in 0..${MAX_OPENING_FLOAT}`);
    }
    const shift = await db.transaction('rw', salesTables(), async () => {
      const ctx = await loadCtx();
      if (await findOpenShift(ctx.device.id)) throw new SalesError('SHIFT_ALREADY_OPEN');
      const openedAt = nowIso();
      const s: ShiftDto = {
        id: newId(),
        branchId: ctx.branchId,
        deviceId: ctx.device.id,
        status: 'open',
        businessDate: businessDateOf(openedAt, ctx.tenant.timezone || DEFAULT_TIMEZONE),
        openedBy: input.userId,
        openedAt,
        openingFloat: float,
        closedBy: null,
        closedAt: null,
        expectedCash: null,
        countedCash: null,
        variance: null,
        closeApprovedBy: null,
        zSummary: null,
        version: 1,
      };
      await db.shifts.add(s);
      await db.meta.put({ key: 'ticketSeq', value: { shiftId: s.id, last: 0 } });
      await enqueueOp({
        entity: 'shift',
        action: 'open',
        payload: {
          id: s.id,
          businessDate: s.businessDate,
          openedBy: s.openedBy,
          openedAt: s.openedAt,
          openingFloat: s.openingFloat,
        },
      });
      return s;
    });
    requestPush();
    return shift;
  },

  // ── orders: persisting the cart ──

  /**
   * The ticket number the NEXT new order will get (preview for the cart header; does not consume).
   * NO_OPEN_SHIFT without a shift.
   */
  async nextTicketNo(): Promise<number> {
    const device = await readDevice();
    const shift = await findOpenShift(device?.id);
    if (!device || !shift) throw new SalesError('NO_OPEN_SHIFT');
    const seq = (await db.meta.get('ticketSeq'))?.value as TicketSeqState | undefined;
    return nextTicketSeq(seq, shift.id).last;
  },

  /**
   * Persists the cart as status 'open' and enqueues `order.upsert`.
   * Create (expectedVersion null): requires an open shift; ticketNo from meta.ticketSeq
   * (nextTicketSeq); shiftId/businessDate from the shift; deviceId/branchId from meta.device and
   * the branch; createdBy = userId; createdAt = now; version 1.
   * Edit: stored status must be 'open' (INVALID_TRANSITION otherwise).
   * Always: recomputeOrder(...) from shared; checks EMPTY_ORDER, TABLE_REQUIRED, TABLE_OCCUPIED,
   * CUSTOMER_REQUIRED, APPROVAL_REQUIRED/NOT_AN_APPROVER (requiresManagerApproval with
   * tenant.discountApprovalBp); lines already sent keep sentAt/kitchenStatus/preparingAt/readyAt.
   * Resolves with the persisted aggregate (the cart replaces its draft with toOrderDraft(result)
   * and its expectedVersion with result.order.version).
   */
  saveOrder(input: SaveOrderInput): Promise<OrderAggregate> {
    return persistOrder(input, 'save');
  },

  /**
   * saveOrder + send: every line with kitchenStatus 'pending' gets sentAt = now and kitchenStatus
   * 'new'; order.sentAt = now if null. One version bump, one `order.upsert`. Status stays 'open'.
   */
  sendToKitchen(input: SaveOrderInput): Promise<OrderAggregate> {
    return persistOrder(input, 'send');
  },

  /** saveOrder, then status 'held' (one version bump, one op). New drafts may be held directly. */
  holdOrder(input: SaveOrderInput): Promise<OrderAggregate> {
    return persistOrder(input, 'hold');
  },

  /** held → open. */
  resumeOrder(ref: OrderRef): Promise<OrderAggregate> {
    return changeStatus(ref, 'open', (o) => {
      if (o.status !== 'held') throw new SalesError('INVALID_TRANSITION', `${o.status} → open`);
      return {};
    });
  },

  /** saveOrder, then status 'billed', billedAt = now ("awaiting payment" on the table grid). */
  billOrder(input: SaveOrderInput): Promise<OrderAggregate> {
    return persistOrder(input, 'bill');
  },

  /** billed → open (billedAt cleared) so the order can be edited again. */
  reopenOrder(ref: OrderRef): Promise<OrderAggregate> {
    return changeStatus(ref, 'open', (o) => {
      if (o.status !== 'billed') throw new SalesError('INVALID_TRANSITION', `${o.status} → open`);
      return { billedAt: null };
    });
  },

  /**
   * open|held|billed → cancelled; cancelledAt = now, cancelReason (REASON_REQUIRED if blank),
   * cancelApprovedBy = input.approvedBy, required iff order.sentAt is set (manager PIN).
   */
  async cancelOrder(input: CancelOrderInput): Promise<OrderAggregate> {
    const reason = trimReason(input.reason);
    return changeStatus(input, 'cancelled', async (o) => {
      let cancelApprovedBy: string | null = null;
      if (o.sentAt !== null) {
        if (!input.approvedBy) throw new SalesError('APPROVAL_REQUIRED');
        if (!(await isApprover(input.approvedBy, { requireActive: true }))) {
          throw new SalesError('NOT_AN_APPROVER');
        }
        cancelApprovedBy = input.approvedBy;
      }
      return { cancelledAt: nowIso(), cancelReason: reason, cancelApprovedBy };
    });
  },

  // ── settlement ──

  /**
   * Takes payment and issues the simplified invoice, in ONE Dexie transaction over orders,
   * orderLines, payments, invoices, meta and outbox:
   *  1. load the order (status open|billed, version = expectedVersion), the open shift, tenant,
   *     branch, meta.device and meta.invoiceChain; SELLER_VAT_MISSING if tenant.vatNumber is null;
   *     re-check approval as in saveOrder;
   *  2. plan = planPayments(order.total, tenders); PAYMENT_INCOMPLETE unless plan.complete;
   *  3. auto-send: pending lines get sentAt = now, kitchenStatus 'new' (order.sentAt if null);
   *  4. order: status 'paid', paidAt = now, version + 1;
   *  5. invoiceId = newId(); payments = plan.payments → PaymentDto (newId, kind 'payment',
   *     invoiceId, shiftId/businessDate of the ORDER, receivedBy = userId, createdAt = now);
   *  6. { invoice, nextChainState } = issueInvoice(meta.invoiceChain, { type 'simplified',
   *     shiftId/businessDate of the order, seller = { tenant.nameAr, tenant.vatNumber }, … });
   *  7. write order + lines + payments + invoice + meta.invoiceChain = nextChainState and enqueue
   *     `order.settle` { order, lines, payments, invoice }.
   * The unique [deviceId+counter] index aborts the transaction on a reused counter.
   */
  async settleOrder(input: SettleOrderInput): Promise<SettleResult> {
    const result = await db.transaction('rw', salesTables(), async () => {
      const ctx = await loadCtx();
      await requireOpenShift(ctx);
      const stored = await loadForUpdate(input);
      assertTransition(stored.order.status, 'paid');
      const seller = sellerOf(ctx.tenant);
      if (
        stored.order.discountApprovedBy === null &&
        stored.order.discountTotal > 0 &&
        requiresManagerApproval(stored.order, ctx.tenant.discountApprovalBp)
      ) {
        throw new SalesError('APPROVAL_REQUIRED');
      }
      if (
        stored.order.discountApprovedBy !== null &&
        !(await isApprover(stored.order.discountApprovedBy, { requireActive: false }))
      ) {
        throw new SalesError('NOT_AN_APPROVER');
      }

      const plan = planPayments(stored.order.total, input.tenders);
      if (!plan.complete) throw new SalesError('PAYMENT_INCOMPLETE', undefined, plan);

      const now = nowIso();
      const sent = sendPending(stored.lines, now);
      const lines = sent.lines;
      const order: OrderDto = {
        ...stored.order,
        status: 'paid',
        paidAt: now,
        sentAt: stored.order.sentAt ?? (sent.sent ? now : null),
        version: stored.order.version + 1,
      };

      const invoiceId = newId();
      const payments: PaymentDto[] = plan.payments.map((p) => ({
        id: newId(),
        branchId: order.branchId,
        deviceId: order.deviceId,
        shiftId: order.shiftId,
        orderId: order.id,
        invoiceId,
        kind: 'payment',
        method: p.method,
        amount: p.amount,
        tendered: p.method === 'cash' ? p.tendered : null,
        changeGiven: p.method === 'cash' ? p.changeGiven : null,
        reference: p.method === 'card' ? blankToNull(p.reference) : null,
        receivedBy: input.userId,
        businessDate: order.businessDate,
        createdAt: now,
      }));

      const chain = await readChain();
      const { invoice, nextChainState } = issueNext(chain, {
        id: invoiceId,
        type: 'simplified',
        device: { id: ctx.device.id, code: ctx.device.code },
        branchId: order.branchId,
        shiftId: order.shiftId,
        businessDate: order.businessDate,
        issuedAt: now,
        seller,
        aggregate: { order, lines },
        payments,
        receivedBy: input.userId,
        credit: null,
      });

      await db.orders.put(order);
      await db.orderLines.bulkPut(lines);
      if (payments.length) await db.payments.bulkAdd(payments);
      await db.invoices.add(invoice);
      await db.meta.put({ key: 'invoiceChain', value: nextChainState });
      await enqueueOp({
        entity: 'order',
        action: 'settle',
        payload: { order, lines, payments, invoice },
      });
      return { order: { order, lines }, invoice, payments };
    });
    requestPush();
    return result;
  },

  /**
   * Full refund → credit note, on the device that settled the order (local data only, works
   * offline). One transaction: order status 'paid' (ALREADY_REFUNDED / INVALID_TRANSITION
   * otherwise); an open shift (NO_OPEN_SHIFT); approvedBy is an active approver
   * (NOT_AN_APPROVER); reason non-blank. Refund payments = planRefundPayments(original payments)
   * with kind 'refund', invoiceId = the credit note, shiftId/businessDate of the CURRENT shift;
   * credit note = issueInvoice(chain, { type 'credit_note', current shift, aggregate = the order
   * with status 'refunded', credit: { originalInvoiceId, reason, approvedBy } }) — it takes the
   * next counter on this device's chain. Order status 'refunded', version + 1. Enqueue
   * `order.refund` { orderId, orderVersion, invoice, payments }.
   */
  async refundOrder(input: RefundOrderInput): Promise<RefundResult> {
    const reason = trimReason(input.reason);
    const result = await db.transaction('rw', salesTables(), async () => {
      const ctx = await loadCtx();
      const shift = await requireOpenShift(ctx);
      const stored = await loadForUpdate(input);
      if (stored.order.status === 'refunded') throw new SalesError('ALREADY_REFUNDED');
      assertTransition(stored.order.status, 'refunded');
      if (!(await isApprover(input.approvedBy, { requireActive: true }))) {
        throw new SalesError('NOT_AN_APPROVER');
      }
      const seller = sellerOf(ctx.tenant);

      const docs = await db.invoices.where('orderId').equals(stored.order.id).toArray();
      if (docs.some((d) => d.type === 'credit_note')) throw new SalesError('ALREADY_REFUNDED');
      const original = docs.find((d) => d.type === 'simplified');
      if (!original)
        throw new SalesError('ORDER_NOT_FOUND', 'The original invoice is not on this device');
      const originals = (await db.payments.where('invoiceId').equals(original.id).toArray())
        .filter((p) => p.kind === 'payment')
        .sort((a, b) =>
          a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1,
        );

      const now = nowIso();
      const order: OrderDto = {
        ...stored.order,
        status: 'refunded',
        version: stored.order.version + 1,
      };
      const creditNoteId = newId();
      const payments: PaymentDto[] = planRefundPayments(originals).map((p) => ({
        id: newId(),
        branchId: order.branchId,
        deviceId: ctx.device.id,
        shiftId: shift.id,
        orderId: order.id,
        invoiceId: creditNoteId,
        kind: 'refund',
        method: p.method,
        amount: p.amount,
        tendered: null,
        changeGiven: null,
        reference: null,
        receivedBy: input.userId,
        businessDate: shift.businessDate,
        createdAt: now,
      }));

      const chain = await readChain();
      const { invoice: creditNote, nextChainState } = issueNext(chain, {
        id: creditNoteId,
        type: 'credit_note',
        device: { id: ctx.device.id, code: ctx.device.code },
        branchId: order.branchId,
        shiftId: shift.id,
        businessDate: shift.businessDate,
        issuedAt: now,
        seller,
        aggregate: { order, lines: stored.lines },
        payments,
        receivedBy: input.userId,
        credit: { originalInvoiceId: original.id, reason, approvedBy: input.approvedBy },
      });

      await db.orders.put(order);
      if (payments.length) await db.payments.bulkAdd(payments);
      await db.invoices.add(creditNote);
      await db.meta.put({ key: 'invoiceChain', value: nextChainState });
      await enqueueOp({
        entity: 'order',
        action: 'refund',
        payload: { orderId: order.id, orderVersion: order.version, invoice: creditNote, payments },
      });
      return { order: { order, lines: stored.lines }, creditNote, payments };
    });
    requestPush();
    return result;
  },

  // ── reads (one-shot; prefer the live hooks in screens) ──

  getOrder(orderId: string): Promise<OrderAggregate | undefined> {
    return readAggregate(orderId);
  },

  /** Active orders (open|held|billed) of this device, oldest first. */
  async listOpenOrders(): Promise<OrderAggregate[]> {
    const orders = await db.orders
      .where('status')
      .anyOf([...ACTIVE_ORDER_STATUSES])
      .toArray();
    orders.sort((a, b) =>
      a.createdAt === b.createdAt ? a.ticketNo - b.ticketNo : a.createdAt < b.createdAt ? -1 : 1,
    );
    return readAggregates(orders);
  },

  /** Every order of a shift (any status), newest first: the /pos/orders list. */
  async listShiftOrders(shiftId: string): Promise<OrderAggregate[]> {
    const orders = await db.orders.where('shiftId').equals(shiftId).toArray();
    orders.sort((a, b) =>
      a.createdAt === b.createdAt ? b.ticketNo - a.ticketNo : a.createdAt < b.createdAt ? 1 : -1,
    );
    return readAggregates(orders);
  },

  getInvoice(invoiceId: string): Promise<InvoiceDto | undefined> {
    return db.invoices.get(invoiceId);
  },

  /** The order's simplified invoice and credit note (if any), by counter. */
  async getInvoicesForOrder(orderId: string): Promise<InvoiceDto[]> {
    const docs = await db.invoices.where('orderId').equals(orderId).toArray();
    return docs.sort((a, b) => a.counter - b.counter);
  },

  /** Occupied dine-in tables of this device, keyed by tableId. */
  async getTableOccupancy(): Promise<Record<string, TableOccupancy>> {
    const orders = await db.orders
      .where('status')
      .anyOf([...ACTIVE_ORDER_STATUSES])
      .toArray();
    const out: Record<string, TableOccupancy> = {};
    for (const o of orders) {
      if (!o.tableId) continue;
      out[o.tableId] = {
        tableId: o.tableId,
        orderId: o.id,
        status: o.status === 'billed' ? 'awaiting_payment' : 'occupied',
        ticketNo: o.ticketNo,
        total: o.total,
        guests: o.guests,
        since: o.createdAt,
      };
    }
    return out;
  },

  /**
   * Assembles ReceiptInput from Dexie (tenant, branch, meta.device code, invoice, original invoice,
   * order aggregate, this invoice's payments, table name, receivedBy user) and returns
   * buildReceiptModel(...). undefined if the invoice is not local.
   */
  async getReceiptModel(
    invoiceId: string,
    opts?: { isCopy?: boolean },
  ): Promise<ReceiptModel | undefined> {
    const invoice = await db.invoices.get(invoiceId);
    if (!invoice) return undefined;
    const [tenant, branch, aggregate, payments, original, cashier] = await Promise.all([
      db.tenant.toCollection().first(),
      db.branches.toCollection().first(),
      readAggregate(invoice.orderId),
      db.payments.where('invoiceId').equals(invoice.id).toArray(),
      invoice.originalInvoiceId ? db.invoices.get(invoice.originalInvoiceId) : undefined,
      db.users.get(invoice.receivedBy),
    ]);
    if (!tenant || !branch || !aggregate) return undefined;
    const table = aggregate.order.tableId
      ? await db.diningTables.get(aggregate.order.tableId)
      : undefined;
    payments.sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1,
    );
    const dash = invoice.invoiceNumber.lastIndexOf('-');
    return buildReceiptModel({
      tenant,
      branch,
      deviceCode:
        dash > 0 ? invoice.invoiceNumber.slice(0, dash) : ((await readDevice())?.code ?? ''),
      invoice,
      originalInvoice: original
        ? { invoiceNumber: original.invoiceNumber, issuedAt: original.issuedAt }
        : null,
      aggregate,
      payments,
      tableName: table?.name ?? null,
      cashier: cashier ? { nameAr: cashier.nameAr, nameEn: cashier.nameEn } : null,
      isCopy: opts?.isCopy ?? false,
    });
  },

  // ── manager approval (local bcrypt check, §4) ──

  /** Active users with a PIN and role owner|admin|manager (pulled staff), by name. */
  async listApprovers(): Promise<StaffDto[]> {
    const users = await db.users.toArray();
    return users
      .filter(
        (u) => u.isActive && !!u.pinHash && (APPROVER_ROLES as readonly string[]).includes(u.role),
      )
      .sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  },

  /**
   * bcrypt.compare(pin, user.pinHash) for an active approver. false for a wrong PIN, a
   * non-approver or an unknown user. Lockout (30 s after 5 failures) is the dialog's job.
   */
  async verifyApproverPin(userId: string, pin: string): Promise<boolean> {
    const u = await db.users.get(userId);
    if (!u || !u.isActive || !u.pinHash) return false;
    if (!(APPROVER_ROLES as readonly string[]).includes(u.role)) return false;
    try {
      return await bcrypt.compare(pin, u.pinHash);
    } catch {
      return false;
    }
  },

  // ── unsynced work (revoked-device warning, decision #62) ──

  /**
   * Counts of unsynced work: ops = outbox + outboxFailed rows; sales = those rows whose action is
   * 'settle' or 'refund'. Sent as PENDING_OPS_HEADER (= ops) on pull/push, and shown on the
   * revoked screen ("N unsynced sales are stuck; contact admin"). Readable without a binding.
   */
  async getUnsyncedCounts(): Promise<{ ops: number; sales: number }> {
    const [a, b] = await Promise.all([db.outbox.toArray(), db.outboxFailed.toArray()]);
    const all = [...a, ...b];
    return { ops: all.length, sales: all.filter((r) => SALE_ACTIONS.includes(r.action)).length };
  },
};

// M6 X1 (#136): the idle auto-lock waits for these writes to settle (busy.ts whenRepoIdle).
trackRepoMutations(salesRepo, [
  'openShift',
  'saveOrder',
  'sendToKitchen',
  'holdOrder',
  'resumeOrder',
  'billOrder',
  'reopenOrder',
  'cancelOrder',
  'settleOrder',
  'refundOrder',
]);
