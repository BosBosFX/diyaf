import { z } from 'zod';
import {
  businessDateSchema,
  isoDateTimeSchema,
  pageSchema,
  paginationQuerySchema,
  uuidSchema,
} from './common';
import {
  invoiceDtoObject,
  invoiceTypeSchema,
  orderAggregateSchema,
  orderDtoObject,
  orderLineWithModifiersSchema,
  orderStatusSchema,
  orderTypeSchema,
  paymentDtoSchema,
} from './sales';

/*
 * Order/invoice READ APIs (M2.3a). ARCHITECTURE §3.4.
 * Keyset pagination (§3): `?limit=1..200 (default 50)&cursor=` → `{ items, nextCursor }`.
 * Order: `id DESC` (UUIDv7 ⇒ newest first). Cursor = 'v1:<last id>' (opaque to clients).
 */

// ───────────────────────────── device: GET /orders/open ─────────────────────────────

/**
 * GET /orders/open (device token, pos|kds). Every live order of the device's branch with status
 * open|held|billed, from ALL devices, with live lines + modifiers. Unpaginated (small set).
 * Used after reconnect / for cross-device table occupancy (consumers arrive in M3).
 */
export const openOrdersResponseSchema = z.object({
  items: z.array(orderAggregateSchema),
  serverTime: isoDateTimeSchema,
});
export type OpenOrdersResponse = z.infer<typeof openOrdersResponseSchema>;

// ───────────────────────────── back office: orders ─────────────────────────────

const dateRange = {
  /** businessDate ≥ from (inclusive). */
  from: businessDateSchema.optional(),
  /** businessDate ≤ to (inclusive). */
  to: businessDateSchema.optional(),
};

/** GET /orders?branchId=&from=&to=&status=&type=&deviceId=&limit=&cursor= (BO). */
export const ordersQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
  ...dateRange,
  status: orderStatusSchema.optional(),
  type: orderTypeSchema.optional(),
  deviceId: uuidSchema.optional(),
});
export type OrdersQuery = z.infer<typeof ordersQuerySchema>;

/** One row of the back-office order list. */
export const orderListItemSchema = orderDtoObject.extend({
  /** devices.code of order.deviceId (e.g. 'P01'). */
  deviceCode: z.string(),
  /** tables.name, null when not dine-in. */
  tableName: z.string().nullable(),
  /** Number of live lines. */
  lineCount: z.number().int(),
  /** The simplified invoice's number once paid, else null. */
  invoiceNumber: z.string().nullable(),
});
export type OrderListItem = z.infer<typeof orderListItemSchema>;
export const ordersPageSchema = pageSchema(orderListItemSchema);
export type OrdersPage = z.infer<typeof ordersPageSchema>;

// ───────────────────────────── back office: invoices ─────────────────────────────

/** GET /invoices?branchId=&from=&to=&type=&deviceId=&chainOk=&limit=&cursor= (BO). */
export const invoicesQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
  ...dateRange,
  type: invoiceTypeSchema.optional(),
  deviceId: uuidSchema.optional(),
  /** 'false' lists only chain breaks. */
  chainOk: z.enum(['true', 'false']).optional(),
});
export type InvoicesQuery = z.infer<typeof invoicesQuerySchema>;

/** InvoiceDto + server-side fields. */
export const invoiceListItemSchema = invoiceDtoObject.extend({
  /** false when counter/PIH did not follow invoice_counters at push time (§5.4). */
  chainOk: z.boolean(),
  deviceCode: z.string(),
  orderTicketNo: z.number().int(),
  orderType: orderTypeSchema,
});
export type InvoiceListItem = z.infer<typeof invoiceListItemSchema>;
export const invoicesPageSchema = pageSchema(invoiceListItemSchema);
export type InvoicesPage = z.infer<typeof invoicesPageSchema>;

// ───────────────────────────── back office: details ─────────────────────────────

/** GET /orders/:id (BO). */
export const orderDetailSchema = z.object({
  order: orderListItemSchema,
  /** Live lines with modifiers, by lineNo. */
  lines: z.array(orderLineWithModifiersSchema),
  /** All payments of the order (kind payment and refund), by createdAt. */
  payments: z.array(paymentDtoSchema),
  /** Simplified invoice and credit note (if any), by counter. */
  invoices: z.array(invoiceListItemSchema),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;

/** GET /invoices/:id (BO). */
export const invoiceDetailSchema = z.object({
  invoice: invoiceListItemSchema,
  order: orderAggregateSchema,
  /** Payments of THIS document (kind payment for an invoice, refund for a credit note). */
  payments: z.array(paymentDtoSchema),
  /** Simplified invoice → its credit note (or null); credit note → its original invoice. */
  related: invoiceListItemSchema.nullable(),
});
export type InvoiceDetail = z.infer<typeof invoiceDetailSchema>;
