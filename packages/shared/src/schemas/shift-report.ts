import { z } from 'zod';
import {
  CASH_MOVEMENT_TYPES,
  ORDER_TYPES,
  PAYMENT_METHODS,
  SHIFT_REPORT_KINDS,
} from '../constants';
import { businessDateSchema, halalasSchema, isoDateTimeSchema, uuidSchema } from './common';

/*
 * Shift report (X and Z), M3.0 contract. ARCHITECTURE §12.3.
 *
 * Produced ONLY by shared `computeShiftReport` (order/shift.ts): the POS computes X live and Z at
 * close (offline), the Z is stored on the shift (`shifts.z_summary`, pushed in `shift.close`) and
 * printed; the server recomputes one from its own rows for GET /shifts/:id (diagnostic only).
 * All money is integer halalas. Fields marked "signed" may be negative.
 * This file depends only on common + constants (sales.ts imports it; no import cycle).
 */

/** Signed integer halalas (expected cash, variance, net figures after refunds). */
export const signedHalalasSchema = z
  .number()
  .int()
  .min(-Number.MAX_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);

const count = z.number().int().nonnegative();
const money = halalasSchema;
const signed = signedHalalasSchema;

/** A user as printed on the report (names snapshotted at generation time). */
export const reportUserSchema = z.object({
  id: uuidSchema,
  /** Unknown user (not in the device's staff list) → '—'. */
  nameAr: z.string().min(1).max(80),
  nameEn: z.string().min(1).max(80),
});
export type ReportUser = z.infer<typeof reportUserSchema>;

export const shiftReportKindSchema = z.enum(SHIFT_REPORT_KINDS);

/** Max cash movements listed on one report (the totals always include all of them). */
export const SHIFT_REPORT_MAX_MOVEMENTS = 200;

export const shiftReportSchema = z
  .object({
    kind: shiftReportKindSchema,
    shiftId: uuidSchema,
    branchId: uuidSchema,
    deviceId: uuidSchema,
    /** devices.code, e.g. 'P01'. */
    deviceCode: z.string().min(1).max(10),
    businessDate: businessDateSchema,
    openedAt: isoDateTimeSchema,
    openedBy: reportUserSchema,
    /** Z only (null on X). */
    closedAt: isoDateTimeSchema.nullable(),
    closedBy: reportUserSchema.nullable(),
    /** Z only, iff cash.variance ≠ 0: the manager whose PIN approved the close. */
    closeApprovedBy: reportUserSchema.nullable(),
    /** When this report was computed (device clock; Z: = closedAt). Printed as "printed at". */
    generatedAt: isoDateTimeSchema,
    currency: z.literal('SAR'),

    /** Simplified invoices whose shiftId = this shift (paid orders). */
    sales: z.object({
      count,
      /** Σ grossTotal (before discounts, VAT-inclusive). */
      gross: money,
      /** Σ discountTotal. */
      discounts: money,
      /** Σ total (VAT-inclusive) = gross − discounts = net + vat. */
      total: money,
      /** Σ vatTotal. */
      vat: money,
      /** Σ netTotal (excl. VAT). */
      net: money,
    }),
    /** Credit notes whose shiftId = this shift (refunds issued in this shift, any original shift). */
    refunds: z.object({ count, total: money, vat: money, net: money }),
    /** sales − refunds, field by field (signed). */
    netSales: z.object({ total: signed, vat: signed, net: signed }),

    /** Orders whose shiftId = this shift. */
    orders: z.object({
      /** status paid or refunded (each has exactly one simplified invoice; = sales.count). */
      paid: count,
      cancelled: count,
      /** Σ total of the cancelled orders (as they stood when cancelled). */
      cancelledTotal: money,
      /** open|held|billed at generation time (always 0 on a Z: close requires none). */
      active: count,
      /** roundHalfUpDiv(sales.total, sales.count); 0 when count = 0. */
      averageTicket: money,
    }),
    /** One row per ORDER_TYPES value, in that order, from this shift's simplified invoices. */
    byOrderType: z
      .array(z.object({ type: z.enum(ORDER_TYPES), count, total: money }))
      .length(ORDER_TYPES.length),

    /** One row per PAYMENT_METHODS value, in that order. Payments whose shiftId = this shift. */
    payments: z
      .array(
        z.object({
          method: z.enum(PAYMENT_METHODS),
          /** kind 'payment' rows. */
          count,
          /** Σ amount (applied to orders; cash = tendered − change). */
          amount: money,
          /** kind 'refund' rows. */
          refundCount: count,
          refunds: money,
          /** amount − refunds (signed). */
          net: signed,
        }),
      )
      .length(PAYMENT_METHODS.length),

    /** Cash drawer. expected = openingFloat + sales − refunds + cashIn − cashOut. */
    cash: z.object({
      openingFloat: money,
      /** Σ amount of cash payments (kind payment), i.e. cash kept, change already excluded. */
      sales: money,
      /** Σ amount of cash refunds (kind refund). */
      refunds: money,
      /** Σ cash movements type 'in'. */
      cashIn: money,
      /** Σ cash movements type 'out'. */
      cashOut: money,
      /** signed. */
      expected: signed,
      /** Z only: the blind count. null on X. */
      counted: money.nullable(),
      /** Z only: counted − expected (signed). null on X. */
      variance: signed.nullable(),
      /** Informational: Σ tendered and Σ changeGiven of cash payments. */
      tendered: money,
      changeGiven: money,
    }),
    /** This shift's cash movements, by createdAt then id (at most SHIFT_REPORT_MAX_MOVEMENTS). */
    cashMovements: z
      .array(
        z.object({
          id: uuidSchema,
          type: z.enum(CASH_MOVEMENT_TYPES),
          amount: money,
          reason: z.string().min(1).max(200),
          createdAt: isoDateTimeSchema,
          user: reportUserSchema,
          /** 'out' only: the approving manager. */
          approvedBy: reportUserSchema.nullable(),
        }),
      )
      .max(SHIFT_REPORT_MAX_MOVEMENTS),

    /** Invoice/credit-note numbers of this shift by counter (both types); null when none. */
    documents: z.object({
      first: z.string().nullable(),
      last: z.string().nullable(),
      /** sales.count + refunds.count. */
      count,
    }),

    /** Simplified invoices grouped by invoice.receivedBy, total desc, then name. */
    byCashier: z.array(z.object({ user: reportUserSchema, count, total: money })),
  })
  .superRefine((r, ctx) => {
    const fail = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', message, path });
    const s = r.sales;
    if (s.total !== s.gross - s.discounts)
      fail(['sales', 'total'], 'total_ne_gross_minus_discounts');
    if (s.total !== s.net + s.vat) fail(['sales', 'total'], 'total_ne_net_plus_vat');
    if (r.refunds.total !== r.refunds.net + r.refunds.vat)
      fail(['refunds', 'total'], 'total_ne_net_plus_vat');
    (['total', 'vat', 'net'] as const).forEach((k) => {
      if (r.netSales[k] !== r.sales[k] - r.refunds[k]) fail(['netSales', k], 'net_sales_mismatch');
    });
    const c = r.cash;
    if (c.expected !== c.openingFloat + c.sales - c.refunds + c.cashIn - c.cashOut)
      fail(['cash', 'expected'], 'expected_cash_mismatch');
    if (r.kind === 'z') {
      if (r.closedAt === null || r.closedBy === null || c.counted === null || c.variance === null)
        fail(['kind'], 'z_missing_close_fields');
      else if (c.variance !== c.counted - c.expected)
        fail(['cash', 'variance'], 'variance_mismatch');
      if ((c.variance !== null && c.variance !== 0) !== (r.closeApprovedBy !== null))
        fail(['closeApprovedBy'], 'close_approval_iff_variance');
    } else if (
      r.closedAt !== null ||
      r.closedBy !== null ||
      r.closeApprovedBy !== null ||
      c.counted !== null ||
      c.variance !== null
    ) {
      fail(['kind'], 'x_has_close_fields');
    }
  });
export type ShiftReport = z.infer<typeof shiftReportSchema>;
