import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { branchId, inCheck, money, std, stdNoDelete, ts } from './_common';
import {
  CASH_MOVEMENT_TYPES,
  DISCOUNT_TYPES,
  INVOICE_TYPES,
  KITCHEN_STATUSES,
  ORDER_STATUSES,
  ORDER_TYPES,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  SHIFT_STATUSES,
} from './_enums';
import { items, modifierGroups, modifiers } from './catalog';
import { tables } from './floor';
import { devices, users } from './tenancy';

const deviceId = () =>
  uuid()
    .notNull()
    .references(() => devices.id);
const userRef = () => uuid().references(() => users.id);

export const shifts = pgTable(
  'shifts',
  {
    ...std(),
    branchId: branchId(),
    deviceId: deviceId(),
    status: text().notNull(),
    businessDate: date({ mode: 'string' }).notNull(),
    openedBy: uuid()
      .notNull()
      .references(() => users.id),
    openedAt: ts().notNull(),
    openingFloat: money().notNull(),
    closedBy: userRef(),
    closedAt: ts(),
    expectedCash: money(),
    countedCash: money(),
    variance: money(),
    /** M3: manager approver of a close with variance ≠ 0 (decision #90). */
    closeApprovedBy: userRef(),
    zSummary: jsonb(),
  },
  (t) => [
    inCheck('shifts_status_check', t.status, SHIFT_STATUSES),
    check(
      'shifts_close_approval_check',
      sql`(${t.closeApprovedBy} IS NULL OR (${t.status} = 'closed' AND ${t.variance} <> 0)) AND (${t.status} <> 'closed' OR ${t.variance} = 0 OR ${t.closeApprovedBy} IS NOT NULL)`,
    ),
    uniqueIndex('shifts_open_per_device_uq')
      .on(t.tenantId, t.deviceId)
      .where(sql`${t.status} = 'open'`),
    index('shifts_tenant_branch_date_idx').on(t.tenantId, t.branchId, t.businessDate),
  ],
);

export const cashMovements = pgTable(
  'cash_movements',
  {
    ...std(),
    branchId: branchId(),
    deviceId: deviceId(),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    type: text().notNull(),
    amount: money().notNull(),
    reason: text().notNull(),
    /** M3: manager approver, required iff type = 'out' (decision #90). */
    approvedBy: userRef(),
    businessDate: date({ mode: 'string' }).notNull(),
  },
  (t) => [
    inCheck('cash_movements_type_check', t.type, CASH_MOVEMENT_TYPES),
    check('cash_movements_amount_check', sql`${t.amount} > 0`),
    check(
      'cash_movements_approval_check',
      sql`(${t.type} = 'out') = (${t.approvedBy} IS NOT NULL)`,
    ),
    index('cash_movements_tenant_shift_idx').on(t.tenantId, t.shiftId),
  ],
);

export const orders = pgTable(
  'orders',
  {
    ...std(),
    branchId: branchId(),
    deviceId: deviceId(),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    ticketNo: integer().notNull(),
    type: text().notNull(),
    status: text().notNull(),
    tableId: uuid().references(() => tables.id),
    guests: integer(),
    customerName: text(),
    customerPhone: text(),
    note: text(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    discountType: text(),
    discountValue: money(),
    discountReason: text(),
    discountApprovedBy: userRef(),
    grossTotal: money().notNull(),
    discountTotal: money().notNull(),
    total: money().notNull(),
    vatTotal: money().notNull(),
    netTotal: money().notNull(),
    sentAt: ts(),
    billedAt: ts(),
    paidAt: ts(),
    cancelledAt: ts(),
    cancelReason: text(),
    /** Approver (owner|admin|manager) of a cancel after the order was sent to the kitchen (decision #61). */
    cancelApprovedBy: userRef(),
    businessDate: date({ mode: 'string' }).notNull(),
  },
  (t) => [
    inCheck('orders_type_check', t.type, ORDER_TYPES),
    check(
      'orders_cancel_approval_check',
      sql`(${t.cancelApprovedBy} IS NULL OR ${t.status} = 'cancelled') AND (${t.status} <> 'cancelled' OR ${t.sentAt} IS NULL OR ${t.cancelApprovedBy} IS NOT NULL)`,
    ),
    inCheck('orders_status_check', t.status, ORDER_STATUSES),
    check(
      'orders_discount_type_check',
      sql`${t.discountType} IS NULL OR ${t.discountType} IN (${sql.raw(DISCOUNT_TYPES.map((v) => `'${v}'`).join(', '))})`,
    ),
    check('orders_dine_in_table_check', sql`${t.type} <> 'dine_in' OR ${t.tableId} IS NOT NULL`),
    check('orders_total_check', sql`${t.total} = ${t.netTotal} + ${t.vatTotal}`),
    check(
      'orders_amounts_nonneg_check',
      sql`${t.grossTotal} >= 0 AND ${t.discountTotal} >= 0 AND ${t.total} >= 0 AND ${t.vatTotal} >= 0 AND ${t.netTotal} >= 0`,
    ),
    index('orders_tenant_branch_status_idx').on(t.tenantId, t.branchId, t.status),
    index('orders_tenant_branch_date_idx').on(t.tenantId, t.branchId, t.businessDate),
    index('orders_tenant_shift_idx').on(t.tenantId, t.shiftId),
  ],
);

export const orderLines = pgTable(
  'order_lines',
  {
    ...std(),
    branchId: branchId(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    itemId: uuid()
      .notNull()
      .references(() => items.id),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    stationId: uuid(),
    qty: integer().notNull(),
    unitPrice: money().notNull(),
    modifiersUnitTotal: money().notNull(),
    gross: money().notNull(),
    discountType: text(),
    discountValue: money(),
    discountReason: text(),
    lineDiscount: money().notNull().default(0),
    orderDiscountShare: money().notNull().default(0),
    total: money().notNull(),
    vatRateBp: integer().notNull(),
    vat: money().notNull(),
    net: money().notNull(),
    note: text(),
    kitchenStatus: text().notNull(),
    sentAt: ts(),
    preparingAt: ts(),
    readyAt: ts(),
    /**
     * M6 X2 (decision #130): the KDS "Served" step. Server-owned like readyAt; set only on a
     * line that is 'ready' (kitchen_status stays 'ready'). Served = ready AND served_at set.
     */
    servedAt: ts(),
  },
  (t) => [
    inCheck('order_lines_kitchen_status_check', t.kitchenStatus, KITCHEN_STATUSES),
    check('order_lines_served_check', sql`${t.servedAt} IS NULL OR ${t.kitchenStatus} = 'ready'`),
    check('order_lines_qty_check', sql`${t.qty} > 0`),
    check('order_lines_total_check', sql`${t.total} = ${t.net} + ${t.vat}`),
    uniqueIndex('order_lines_order_line_no_uq')
      .on(t.tenantId, t.orderId, t.lineNo)
      .where(sql`${t.deletedAt} IS NULL`),
    index('order_lines_kitchen_idx').on(t.tenantId, t.branchId, t.kitchenStatus),
  ],
);

export const orderLineModifiers = pgTable(
  'order_line_modifiers',
  {
    ...std(),
    orderLineId: uuid()
      .notNull()
      .references(() => orderLines.id, { onDelete: 'cascade' }),
    modifierId: uuid()
      .notNull()
      .references(() => modifiers.id),
    groupId: uuid()
      .notNull()
      .references(() => modifierGroups.id),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    priceDelta: money().notNull(),
    qty: integer().notNull().default(1),
  },
  (t) => [index('order_line_modifiers_line_idx').on(t.tenantId, t.orderLineId)],
);

export const invoices = pgTable(
  'invoices',
  {
    ...std(),
    branchId: branchId(),
    deviceId: deviceId(),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    type: text().notNull(),
    originalInvoiceId: uuid().references((): AnyPgColumn => invoices.id),
    creditReason: text(),
    /** Credit notes: the approver (owner|admin|manager) who entered their PIN (decision #45). */
    approvedBy: userRef(),
    counter: integer().notNull(),
    invoiceNumber: text().notNull(),
    issuedAt: ts().notNull(),
    businessDate: date({ mode: 'string' }).notNull(),
    sellerName: text().notNull(),
    sellerVatNumber: text().notNull(),
    grossTotal: money().notNull(),
    discountTotal: money().notNull(),
    total: money().notNull(),
    vatTotal: money().notNull(),
    netTotal: money().notNull(),
    previousHash: text().notNull(),
    hash: text().notNull(),
    hashScheme: text().notNull().default('json-v1'),
    qrBase64: text().notNull(),
    chainOk: boolean().notNull().default(true),
    receivedBy: uuid()
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    inCheck('invoices_type_check', t.type, INVOICE_TYPES),
    check(
      'invoices_credit_note_check',
      sql`(${t.type} = 'credit_note') = (${t.originalInvoiceId} IS NOT NULL) AND (${t.type} = 'credit_note') = (${t.creditReason} IS NOT NULL)`,
    ),
    check(
      'invoices_credit_note_approval_check',
      sql`(${t.type} = 'credit_note') = (${t.approvedBy} IS NOT NULL)`,
    ),
    check('invoices_counter_check', sql`${t.counter} > 0`),
    check(
      'invoices_amounts_nonneg_check',
      sql`${t.grossTotal} >= 0 AND ${t.discountTotal} >= 0 AND ${t.total} >= 0 AND ${t.vatTotal} >= 0 AND ${t.netTotal} >= 0`,
    ),
    uniqueIndex('invoices_device_counter_uq').on(t.tenantId, t.deviceId, t.counter),
    uniqueIndex('invoices_number_uq').on(t.tenantId, t.invoiceNumber),
    uniqueIndex('invoices_order_simplified_uq')
      .on(t.tenantId, t.orderId)
      .where(sql`${t.type} = 'simplified'`),
    uniqueIndex('invoices_original_credit_uq')
      .on(t.tenantId, t.originalInvoiceId)
      .where(sql`${t.type} = 'credit_note'`),
    index('invoices_tenant_branch_date_idx').on(t.tenantId, t.branchId, t.businessDate),
    // M4.0: all-branch report/dashboard range scans (decision #104).
    index('invoices_tenant_date_idx').on(t.tenantId, t.businessDate),
  ],
);

export const payments = pgTable(
  'payments',
  {
    ...std(),
    branchId: branchId(),
    deviceId: deviceId(),
    shiftId: uuid()
      .notNull()
      .references(() => shifts.id),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    invoiceId: uuid()
      .notNull()
      .references(() => invoices.id),
    kind: text().notNull(),
    method: text().notNull(),
    amount: money().notNull(),
    tendered: money(),
    changeGiven: money(),
    reference: text(),
    receivedBy: uuid()
      .notNull()
      .references(() => users.id),
    businessDate: date({ mode: 'string' }).notNull(),
  },
  (t) => [
    inCheck('payments_kind_check', t.kind, PAYMENT_KINDS),
    inCheck('payments_method_check', t.method, PAYMENT_METHODS),
    check('payments_amount_check', sql`${t.amount} > 0`),
    index('payments_tenant_order_idx').on(t.tenantId, t.orderId),
    index('payments_tenant_shift_idx').on(t.tenantId, t.shiftId),
    index('payments_tenant_branch_date_idx').on(t.tenantId, t.branchId, t.businessDate),
    // M4.0: all-branch payment-methods report (decision #104).
    index('payments_tenant_date_idx').on(t.tenantId, t.businessDate),
  ],
);

export const invoiceCounters = pgTable(
  'invoice_counters',
  {
    ...stdNoDelete(),
    deviceId: deviceId(),
    lastCounter: integer().notNull().default(0),
    lastHash: text().notNull(),
    lastInvoiceId: uuid().references(() => invoices.id),
  },
  (t) => [uniqueIndex('invoice_counters_tenant_device_uq').on(t.tenantId, t.deviceId)],
);
