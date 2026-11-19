import {
  DEFAULT_PIH,
  computeInvoiceHash,
  formatInvoiceNumber,
  newId,
  orderAggregateIssues,
  type InvoiceDto,
  type OrderDto,
  type OrderLineWithModifiers,
  type OrderRefundPayload,
  type OrderSettlePayload,
  type OrderUpsertPayload,
  type PaymentDto,
  type ShiftOpenPayload,
} from '@diyaf/shared';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import {
  devices,
  invoiceCounters,
  invoices,
  items,
  modifierGroups,
  modifiers,
  orderLineModifiers,
  orderLines,
  orders,
  payments,
  shifts,
  tables,
} from '../../db/schema';
import { loadAggregates } from '../orders/service';
import {
  assertExist,
  assertOpenShift,
  assertSameDevice,
  assertUsers,
  OpRejected,
  postWithWarning,
  toDate,
  toDateOrNull,
  type OpOutcome,
  type OpWarning,
  type PushCtx,
} from './push-support';

type OrderRow = typeof orders.$inferSelect;

const TERMINAL = ['paid', 'refunded', 'cancelled'];
const SETTLEABLE = ['open', 'held', 'billed'];

// ───────────────────────────── shared helpers ─────────────────────────────

/** Locks the order row. Another device's order (or another tenant's id) is DEVICE_MISMATCH / NOT_FOUND. */
async function lockOrder(
  tx: Tx,
  ctx: PushCtx,
  id: string,
  foreign: 'mismatch' | 'not_found',
): Promise<OrderRow | null> {
  const [r] = await tx.select().from(orders).where(eq(orders.id, id)).for('update').limit(1);
  if (!r) return null;
  if (r.tenantId !== ctx.tenantId) {
    // Indistinguishable from "does not exist" for another tenant's id.
    throw foreign === 'mismatch'
      ? new OpRejected('DEVICE_MISMATCH', 'order belongs to another device')
      : new OpRejected('NOT_FOUND', 'order not found');
  }
  if (r.deviceId !== ctx.deviceId || r.branchId !== ctx.branchId)
    throw new OpRejected('DEVICE_MISMATCH', 'order belongs to another device');
  return r;
}

/** Item, modifier, group, table and user refs of an order aggregate (§5.4.12). */
async function assertAggregateRefs(
  tx: Tx,
  ctx: PushCtx,
  o: OrderDto,
  lines: readonly OrderLineWithModifiers[],
  warnings?: OpWarning[],
): Promise<void> {
  const mods = lines.flatMap((l) => l.modifiers);
  await assertExist(
    tx,
    items,
    lines.map((l) => l.itemId),
    ctx,
    'item',
  );
  await assertExist(
    tx,
    modifiers,
    mods.map((m) => m.modifierId),
    ctx,
    'modifier',
  );
  await assertExist(
    tx,
    modifierGroups,
    mods.map((m) => m.groupId),
    ctx,
    'modifier group',
  );
  if (o.tableId)
    await assertExist(tx, tables, [o.tableId], ctx, 'table', eq(tables.branchId, ctx.branchId));
  await assertUsers(tx, ctx, [o.createdBy], {}, 'createdBy', warnings);
  await assertUsers(
    tx,
    ctx,
    [o.discountApprovedBy],
    { approver: true },
    'discountApprovedBy',
    warnings,
  );
  // A cancel approval needs a live, active approver (decision #61).
  await assertUsers(
    tx,
    ctx,
    [o.cancelApprovedBy],
    { approver: true, liveActive: true },
    'cancelApprovedBy',
  );
}

/** Shared server-side recompute (§5.4.10, decision #50). */
function assertTotals(order: OrderDto, lines: readonly OrderLineWithModifiers[]): void {
  const issues = orderAggregateIssues({ order, lines: [...lines] });
  const first = issues[0];
  if (first) {
    const path = first.path.join('.');
    throw new OpRejected('TOTALS_MISMATCH', `${path ? `${path}: ` : ''}${first.code}`);
  }
}

function orderColumns(o: OrderDto) {
  return {
    branchId: o.branchId,
    deviceId: o.deviceId,
    shiftId: o.shiftId,
    ticketNo: o.ticketNo,
    type: o.type,
    status: o.status,
    tableId: o.tableId,
    guests: o.guests,
    customerName: o.customerName,
    customerPhone: o.customerPhone,
    note: o.note,
    createdBy: o.createdBy,
    discountType: o.discountType,
    discountValue: o.discountValue,
    discountReason: o.discountReason,
    discountApprovedBy: o.discountApprovedBy,
    grossTotal: o.grossTotal,
    discountTotal: o.discountTotal,
    total: o.total,
    vatTotal: o.vatTotal,
    netTotal: o.netTotal,
    sentAt: toDateOrNull(o.sentAt),
    billedAt: toDateOrNull(o.billedAt),
    paidAt: toDateOrNull(o.paidAt),
    cancelledAt: toDateOrNull(o.cancelledAt),
    cancelReason: o.cancelReason,
    cancelApprovedBy: o.cancelApprovedBy,
    businessDate: o.businessDate,
    createdAt: toDate(o.createdAt),
    version: o.version,
  };
}

function lineColumns(l: OrderLineWithModifiers) {
  return {
    branchId: l.branchId,
    orderId: l.orderId,
    lineNo: l.lineNo,
    itemId: l.itemId,
    nameAr: l.nameAr,
    nameEn: l.nameEn,
    stationId: l.stationId,
    qty: l.qty,
    unitPrice: l.unitPrice,
    modifiersUnitTotal: l.modifiersUnitTotal,
    gross: l.gross,
    discountType: l.discountType,
    discountValue: l.discountValue,
    discountReason: l.discountReason,
    lineDiscount: l.lineDiscount,
    orderDiscountShare: l.orderDiscountShare,
    total: l.total,
    vatRateBp: l.vatRateBp,
    vat: l.vat,
    net: l.net,
    note: l.note,
  };
}

/**
 * Writes the order row and diffs its lines/modifiers (§5.3 step 4). Lines missing from the
 * snapshot are soft-deleted FIRST (live (order_id, line_no) unique index). Kitchen fields are
 * server-owned: a line becomes `new` only on the pending -> new transition; preparing/ready never
 * come from a device. Returns the ids of the lines that were sent to the kitchen by this write.
 */
async function writeAggregate(
  tx: Tx,
  ctx: PushCtx,
  o: OrderDto,
  lines: readonly OrderLineWithModifiers[],
  existing: OrderRow | null,
): Promise<string[]> {
  const now = new Date();
  if (existing) {
    await tx
      .update(orders)
      .set(orderColumns(o))
      .where(and(eq(orders.id, o.id), eq(orders.tenantId, ctx.tenantId)));
  } else {
    await tx.insert(orders).values({ id: o.id, tenantId: ctx.tenantId, ...orderColumns(o) });
  }

  const payloadIds = lines.map((l) => l.id);
  const known = await tx
    .select({
      id: orderLines.id,
      tenantId: orderLines.tenantId,
      orderId: orderLines.orderId,
      kitchenStatus: orderLines.kitchenStatus,
      deletedAt: orderLines.deletedAt,
    })
    .from(orderLines)
    .where(inArray(orderLines.id, payloadIds));
  for (const k of known) {
    if (k.tenantId !== ctx.tenantId || k.orderId !== o.id)
      throw new OpRejected('DEVICE_MISMATCH', 'line id belongs to another order');
  }
  const knownById = new Map(known.map((k) => [k.id, k]));

  // 1. soft-delete live lines that are not in the snapshot
  if (existing) {
    await tx
      .update(orderLines)
      .set({ deletedAt: now, version: sql`${orderLines.version} + 1` })
      .where(
        and(
          eq(orderLines.orderId, o.id),
          eq(orderLines.tenantId, ctx.tenantId),
          isNull(orderLines.deletedAt),
          sql`${orderLines.id} NOT IN (${sql.join(
            payloadIds.map((i) => sql`${i}::uuid`),
            sql`, `,
          )})`,
        ),
      );
  }

  // 2. update existing lines (kitchen fields only on pending -> new), 3. insert the new ones
  const newLineIds: string[] = [];
  const inserts: (typeof orderLines.$inferInsert)[] = [];
  for (const l of lines) {
    const k = knownById.get(l.id);
    const sentNow = l.sentAt !== null;
    if (k) {
      const goesNew = k.kitchenStatus === 'pending' && sentNow;
      if (goesNew) newLineIds.push(l.id);
      await tx
        .update(orderLines)
        .set({
          ...lineColumns(l),
          deletedAt: null,
          version: sql`${orderLines.version} + 1`,
          ...(goesNew ? { kitchenStatus: 'new', sentAt: toDate(l.sentAt as string) } : {}),
        })
        .where(and(eq(orderLines.id, l.id), eq(orderLines.tenantId, ctx.tenantId)));
    } else {
      if (sentNow) newLineIds.push(l.id);
      inserts.push({
        id: l.id,
        tenantId: ctx.tenantId,
        ...lineColumns(l),
        kitchenStatus: sentNow ? 'new' : 'pending',
        sentAt: toDateOrNull(l.sentAt),
        preparingAt: null,
        readyAt: null,
        createdAt: toDate(l.createdAt),
      });
    }
  }
  if (inserts.length > 0) await tx.insert(orderLines).values(inserts);

  // modifiers: diff by id per snapshot line
  const mods = lines.flatMap((l) => l.modifiers);
  const modIds = mods.map((m) => m.id);
  const knownMods =
    modIds.length === 0
      ? []
      : await tx
          .select({
            id: orderLineModifiers.id,
            tenantId: orderLineModifiers.tenantId,
            orderLineId: orderLineModifiers.orderLineId,
          })
          .from(orderLineModifiers)
          .where(inArray(orderLineModifiers.id, modIds));
  const lineOf = new Map(mods.map((m) => [m.id, m.orderLineId]));
  for (const k of knownMods) {
    if (k.tenantId !== ctx.tenantId || k.orderLineId !== lineOf.get(k.id))
      throw new OpRejected('DEVICE_MISMATCH', 'modifier id belongs to another line');
  }
  const knownModIds = new Set(knownMods.map((k) => k.id));
  await tx
    .update(orderLineModifiers)
    .set({ deletedAt: now, version: sql`${orderLineModifiers.version} + 1` })
    .where(
      and(
        eq(orderLineModifiers.tenantId, ctx.tenantId),
        inArray(orderLineModifiers.orderLineId, payloadIds),
        isNull(orderLineModifiers.deletedAt),
        modIds.length === 0
          ? undefined
          : sql`${orderLineModifiers.id} NOT IN (${sql.join(
              modIds.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})`,
      ),
    );
  const modInserts: (typeof orderLineModifiers.$inferInsert)[] = [];
  for (const m of mods) {
    const cols = {
      orderLineId: m.orderLineId,
      modifierId: m.modifierId,
      groupId: m.groupId,
      nameAr: m.nameAr,
      nameEn: m.nameEn,
      priceDelta: m.priceDelta,
      qty: m.qty,
    };
    if (knownModIds.has(m.id)) {
      await tx
        .update(orderLineModifiers)
        .set({ ...cols, deletedAt: null, version: sql`${orderLineModifiers.version} + 1` })
        .where(and(eq(orderLineModifiers.id, m.id), eq(orderLineModifiers.tenantId, ctx.tenantId)));
    } else {
      modInserts.push({ id: m.id, tenantId: ctx.tenantId, ...cols });
    }
  }
  if (modInserts.length > 0) await tx.insert(orderLineModifiers).values(modInserts);

  return newLineIds;
}

/**
 * Locks the device's invoice_counters row, stores the document with `chain_ok` (never rejected for
 * chain problems, §5.3 step 5) and advances the mirror to max(counter). Call after the order row
 * exists (FK). The only fiscal rejection: INVOICE_CONFLICT.
 */
async function storeInvoice(tx: Tx, ctx: PushCtx, inv: InvoiceDto, hashOk: boolean): Promise<void> {
  let [c] = await tx
    .select()
    .from(invoiceCounters)
    .where(
      and(eq(invoiceCounters.tenantId, ctx.tenantId), eq(invoiceCounters.deviceId, ctx.deviceId)),
    )
    .for('update')
    .limit(1);
  if (!c) {
    await tx
      .insert(invoiceCounters)
      .values({
        id: newId(),
        tenantId: ctx.tenantId,
        deviceId: ctx.deviceId,
        lastCounter: 0,
        lastHash: DEFAULT_PIH,
      })
      .onConflictDoNothing();
    [c] = await tx
      .select()
      .from(invoiceCounters)
      .where(
        and(eq(invoiceCounters.tenantId, ctx.tenantId), eq(invoiceCounters.deviceId, ctx.deviceId)),
      )
      .for('update')
      .limit(1);
  }
  if (!c) throw new Error('invoice_counters row missing');

  const [clash] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, ctx.tenantId),
        or(
          and(eq(invoices.deviceId, ctx.deviceId), eq(invoices.counter, inv.counter)),
          eq(invoices.invoiceNumber, inv.invoiceNumber),
        ),
      ),
    )
    .limit(1);
  if (clash)
    throw new OpRejected(
      'INVOICE_CONFLICT',
      `counter ${inv.counter} / number ${inv.invoiceNumber} is already used by another invoice`,
    );

  const chainOk = hashOk && inv.counter === c.lastCounter + 1 && inv.previousHash === c.lastHash;
  await tx.insert(invoices).values({
    id: inv.id,
    tenantId: ctx.tenantId,
    createdAt: toDate(inv.issuedAt),
    branchId: inv.branchId,
    deviceId: inv.deviceId,
    shiftId: inv.shiftId,
    orderId: inv.orderId,
    type: inv.type,
    originalInvoiceId: inv.originalInvoiceId,
    creditReason: inv.creditReason,
    approvedBy: inv.approvedBy,
    counter: inv.counter,
    invoiceNumber: inv.invoiceNumber,
    issuedAt: toDate(inv.issuedAt),
    businessDate: inv.businessDate,
    sellerName: inv.sellerName,
    sellerVatNumber: inv.sellerVatNumber,
    grossTotal: inv.grossTotal,
    discountTotal: inv.discountTotal,
    total: inv.total,
    vatTotal: inv.vatTotal,
    netTotal: inv.netTotal,
    previousHash: inv.previousHash,
    hash: inv.hash,
    hashScheme: inv.hashScheme,
    qrBase64: inv.qrBase64,
    chainOk,
    receivedBy: inv.receivedBy,
  });
  // An older counter arriving late never moves the mirror back.
  if (inv.counter > c.lastCounter) {
    await tx
      .update(invoiceCounters)
      .set({
        lastCounter: inv.counter,
        lastHash: inv.hash,
        lastInvoiceId: inv.id,
        version: sql`${invoiceCounters.version} + 1`,
      })
      .where(eq(invoiceCounters.id, c.id));
  }
}

async function storePayments(tx: Tx, ctx: PushCtx, pays: readonly PaymentDto[]): Promise<void> {
  if (pays.length === 0) return;
  await tx.insert(payments).values(
    pays.map((p) => ({
      id: p.id,
      tenantId: ctx.tenantId,
      createdAt: toDate(p.createdAt),
      branchId: p.branchId,
      deviceId: p.deviceId,
      shiftId: p.shiftId,
      orderId: p.orderId,
      invoiceId: p.invoiceId,
      kind: p.kind,
      method: p.method,
      amount: p.amount,
      tendered: p.tendered,
      changeGiven: p.changeGiven,
      reference: p.reference,
      receivedBy: p.receivedBy,
      businessDate: p.businessDate,
    })),
  );
}

/** The invoice id is already stored: same order + type = a replay (stale), anything else = conflict. */
async function findStoredInvoice(tx: Tx, ctx: PushCtx, inv: InvoiceDto): Promise<'none' | 'same'> {
  const [prev] = await tx
    .select({ tenantId: invoices.tenantId, orderId: invoices.orderId, type: invoices.type })
    .from(invoices)
    .where(eq(invoices.id, inv.id))
    .limit(1);
  if (!prev) return 'none';
  if (prev.tenantId === ctx.tenantId && prev.orderId === inv.orderId && prev.type === inv.type)
    return 'same';
  throw new OpRejected('INVOICE_CONFLICT', 'invoice id is already used');
}

// ───────────────────────────── shift.open ─────────────────────────────

export async function applyShiftOpen(
  tx: Tx,
  ctx: PushCtx,
  p: ShiftOpenPayload,
): Promise<OpOutcome> {
  const [prev] = await tx
    .select({
      tenantId: shifts.tenantId,
      deviceId: shifts.deviceId,
      version: shifts.version,
    })
    .from(shifts)
    .where(eq(shifts.id, p.id))
    .limit(1);
  if (prev) {
    if (prev.tenantId !== ctx.tenantId || prev.deviceId !== ctx.deviceId)
      throw new OpRejected('DEVICE_MISMATCH', 'shift belongs to another device');
    return { status: 'stale', serverVersion: prev.version, events: [] };
  }
  const [open] = await tx
    .select({ id: shifts.id })
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, ctx.tenantId),
        eq(shifts.deviceId, ctx.deviceId),
        eq(shifts.status, 'open'),
      ),
    )
    .limit(1);
  if (open) throw new OpRejected('SHIFT_ALREADY_OPEN', 'this device already has an open shift');
  await assertUsers(tx, ctx, [p.openedBy], { pos: true }, 'openedBy');
  await tx.insert(shifts).values({
    id: p.id,
    tenantId: ctx.tenantId,
    createdAt: toDate(p.openedAt),
    branchId: ctx.branchId,
    deviceId: ctx.deviceId,
    status: 'open',
    businessDate: p.businessDate,
    openedBy: p.openedBy,
    openedAt: toDate(p.openedAt),
    openingFloat: p.openingFloat,
  });
  const warnings: OpWarning[] = [];
  await postWithWarning(tx, ctx, { sourceType: 'shift_open', shiftId: p.id }, warnings);
  return {
    status: 'applied',
    warnings,
    events: [
      {
        type: 'shift.opened',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        shiftId: p.id,
        deviceId: ctx.deviceId,
      },
    ],
  };
}

// ───────────────────────────── order.upsert ─────────────────────────────

export async function applyOrderUpsert(
  tx: Tx,
  ctx: PushCtx,
  p: OrderUpsertPayload,
): Promise<OpOutcome> {
  const { order: o, lines } = p;
  assertSameDevice(ctx, o);
  const existing = await lockOrder(tx, ctx, o.id, 'mismatch');
  if (existing) {
    if (o.version <= existing.version)
      return { status: 'stale', serverVersion: existing.version, events: [] };
    if (TERMINAL.includes(existing.status))
      throw new OpRejected('INVALID_TRANSITION', `order is already ${existing.status}`);
  }
  await assertOpenShift(tx, ctx, o.shiftId);
  await assertAggregateRefs(tx, ctx, o, lines);
  assertTotals(o, lines);
  const newLineIds = await writeAggregate(tx, ctx, o, lines, existing);
  return {
    status: 'applied',
    events: [
      {
        type: 'order.changed',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        orderId: o.id,
        status: o.status,
        newLineIds,
      },
    ],
  };
}

/** Decision #82: the number must be exactly <token device code>-<zero-padded counter>. */
async function assertInvoiceNumber(tx: Tx, ctx: PushCtx, inv: InvoiceDto): Promise<void> {
  const [d] = await tx
    .select({ code: devices.code })
    .from(devices)
    .where(and(eq(devices.id, ctx.deviceId), eq(devices.tenantId, ctx.tenantId)))
    .limit(1);
  let expected: string | null;
  try {
    expected = d ? formatInvoiceNumber(d.code, inv.counter) : null;
  } catch {
    expected = null;
  }
  if (expected !== inv.invoiceNumber)
    throw new OpRejected(
      'INVOICE_NUMBER_MISMATCH',
      `invoice number must be ${expected ?? 'derived from the device code and counter'}`,
    );
}

/** Recomputes the json-v1 hash; false on a mismatch (the invoice is still accepted, #82). */
function hashMatches(
  inv: InvoiceDto,
  lines: readonly OrderLineWithModifiers[],
  pays: readonly PaymentDto[],
): boolean {
  if (inv.hashScheme !== 'json-v1') return true;
  try {
    return computeInvoiceHash({ invoice: inv, lines, payments: pays }) === inv.hash;
  } catch {
    return false;
  }
}

/** Anomalies recorded on an applied fiscal op: business date vs its shift's. */
function checkBusinessDate(
  inv: InvoiceDto,
  shiftBusinessDate: string,
  warnings: OpWarning[],
): void {
  if (inv.businessDate !== shiftBusinessDate)
    warnings.push({
      code: 'BUSINESS_DATE_MISMATCH',
      field: 'invoice.businessDate',
      detail: `${inv.businessDate} != shift ${shiftBusinessDate}`,
    });
}

// ───────────────────────────── order.settle ─────────────────────────────

export async function applyOrderSettle(
  tx: Tx,
  ctx: PushCtx,
  p: OrderSettlePayload,
): Promise<OpOutcome> {
  const { order: o, lines, payments: pays, invoice: inv } = p;
  assertSameDevice(ctx, o);
  assertSameDevice(ctx, inv);
  pays.forEach((x) => assertSameDevice(ctx, x));

  const existing = await lockOrder(tx, ctx, o.id, 'mismatch');
  if ((await findStoredInvoice(tx, ctx, inv)) === 'same')
    return { status: 'stale', serverVersion: existing?.version, events: [] };
  if (existing && !SETTLEABLE.includes(existing.status))
    throw new OpRejected('INVALID_TRANSITION', `order is already ${existing.status}`);

  await assertInvoiceNumber(tx, ctx, inv);
  const warnings: OpWarning[] = [];
  const shiftDate = await assertOpenShift(tx, ctx, o.shiftId, { allowClosed: warnings });
  await assertAggregateRefs(tx, ctx, o, lines, warnings);
  await assertUsers(
    tx,
    ctx,
    [inv.receivedBy, ...pays.map((x) => x.receivedBy)],
    {},
    'receivedBy',
    warnings,
  );
  assertTotals(o, lines);
  checkBusinessDate(inv, shiftDate, warnings);
  const hashOk = hashMatches(inv, lines, pays);
  if (!hashOk) warnings.push({ code: 'HASH_MISMATCH', field: 'invoice.hash' });

  const newLineIds = await writeAggregate(tx, ctx, o, lines, existing);
  await storeInvoice(tx, ctx, inv, hashOk);
  await storePayments(tx, ctx, pays);
  await postWithWarning(tx, ctx, { sourceType: 'sale', invoiceId: inv.id }, warnings);
  return {
    status: 'applied',
    warnings,
    events: [
      {
        type: 'order.changed',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        orderId: o.id,
        status: o.status,
        newLineIds,
      },
      {
        type: 'order.settled',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        orderId: o.id,
        invoiceId: inv.id,
      },
    ],
  };
}

// ───────────────────────────── order.refund ─────────────────────────────

export async function applyOrderRefund(
  tx: Tx,
  ctx: PushCtx,
  p: OrderRefundPayload,
): Promise<OpOutcome> {
  const { invoice: inv, payments: pays } = p;
  assertSameDevice(ctx, inv);
  pays.forEach((x) => assertSameDevice(ctx, x));

  const order = await lockOrder(tx, ctx, p.orderId, 'not_found');
  if (!order) throw new OpRejected('NOT_FOUND', 'order not found');
  if ((await findStoredInvoice(tx, ctx, inv)) === 'same')
    return { status: 'stale', serverVersion: order.version, events: [] };
  if (order.status !== 'paid')
    throw new OpRejected(
      'INVALID_TRANSITION',
      `order is ${order.status}, only a paid order can be refunded`,
    );

  const [original] = await tx
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.id, inv.originalInvoiceId as string),
        eq(invoices.tenantId, ctx.tenantId),
        eq(invoices.orderId, order.id),
        eq(invoices.type, 'simplified'),
      ),
    )
    .limit(1);
  if (!original) throw new OpRejected('NOT_FOUND', 'original invoice not found');
  if (
    inv.grossTotal !== original.grossTotal ||
    inv.discountTotal !== original.discountTotal ||
    inv.total !== original.total ||
    inv.vatTotal !== original.vatTotal ||
    inv.netTotal !== original.netTotal
  )
    throw new OpRejected(
      'VALIDATION_FAILED',
      'credit note totals differ from the original invoice',
    );

  await assertInvoiceNumber(tx, ctx, inv);
  const warnings: OpWarning[] = [];
  await assertUsers(tx, ctx, [inv.approvedBy], { approver: true }, 'approvedBy', warnings);
  await assertUsers(
    tx,
    ctx,
    [inv.receivedBy, ...pays.map((x) => x.receivedBy)],
    {},
    'receivedBy',
    warnings,
  );
  // The credit note is issued in the CURRENT shift, which may differ from the order's.
  const shiftDate = await assertOpenShift(tx, ctx, inv.shiftId, { allowClosed: warnings });
  checkBusinessDate(inv, shiftDate, warnings);

  // Refund payments should mirror the original payments (method + amount multiset), #81.
  const origPays = await tx
    .select({ method: payments.method, amount: payments.amount })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, ctx.tenantId),
        eq(payments.orderId, order.id),
        eq(payments.kind, 'payment'),
        isNull(payments.deletedAt),
      ),
    );
  const key = (x: { method: string; amount: number }) => `${x.method}:${x.amount}`;
  const a = origPays.map(key).sort().join(',');
  const b = pays.map(key).sort().join(',');
  if (a !== b) warnings.push({ code: 'REFUND_METHODS_DIFFER', field: 'payments' });

  const [agg] = await loadAggregates(tx, ctx.tenantId, [order]);
  const hashOk = hashMatches(inv, agg?.lines ?? [], pays);
  if (!hashOk) warnings.push({ code: 'HASH_MISMATCH', field: 'invoice.hash' });

  const version = p.orderVersion > order.version ? p.orderVersion : order.version + 1;
  await tx
    .update(orders)
    .set({ status: 'refunded', version })
    .where(and(eq(orders.id, order.id), eq(orders.tenantId, ctx.tenantId)));
  await storeInvoice(tx, ctx, inv, hashOk);
  await storePayments(tx, ctx, pays);
  await postWithWarning(tx, ctx, { sourceType: 'refund', invoiceId: inv.id }, warnings);
  return {
    status: 'applied',
    warnings,
    events: [
      {
        type: 'order.refunded',
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        orderId: order.id,
        invoiceId: inv.id,
      },
    ],
  };
}
