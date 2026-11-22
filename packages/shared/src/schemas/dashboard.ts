import { z } from 'zod';
import { calendarDateSchema, halalasSchema, isoDateTimeSchema, uuidSchema } from './common';
import { reportBranchSchema } from './reports';
import { signedHalalasSchema } from './shift-report';

/*
 * Dashboard (M4.0). ARCHITECTURE §13.5.
 * GET /dashboard/summary?branchId= — user JWT, amr=pwd, owner|admin|manager; same branch scope as
 * reports (decision #98). Online-only; the web refetches every 30 s and on window focus.
 * today = businessDateOf(now, tenant.timezone). Figures use the documents' business dates (a
 * late-night sale in a shift opened yesterday counts for yesterday, like every report).
 * Refunds net out of netSales (credit notes dated today); orders and averageTicket count
 * simplified invoices only (decision #105). Built from the same shared builders as the reports
 * (buildSalesSummary for today/yesterday/trend, buildSalesByItem for topItems).
 */

const count = z.number().int().nonnegative();

export const dashboardQuerySchema = z.object({ branchId: uuidSchema.optional() });
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export const DASHBOARD_TOP_ITEMS = 5;
export const DASHBOARD_TREND_DAYS = 7;

export const dashboardSummarySchema = z.object({
  /** Today's business date. */
  businessDate: calendarDateSchema,
  branchId: uuidSchema.nullable(),
  branch: reportBranchSchema.nullable(),
  generatedAt: isoDateTimeSchema,
  currency: z.literal('SAR'),
  today: z.object({
    /** Σ simplified invoice total (VAT-inclusive). */
    sales: halalasSchema,
    /** Σ credit-note total. */
    refunds: halalasSchema,
    /** sales − refunds. */
    netSales: signedHalalasSchema,
    /** Simplified invoices (paid orders). */
    orders: count,
    /** roundHalfUpDiv(sales, orders); 0 when none. */
    averageTicket: halalasSchema,
    /** Σ invoice VAT − Σ credit-note VAT. */
    vat: signedHalalasSchema,
  }),
  /** The previous business date, for a "vs yesterday" hint. */
  yesterday: z.object({ netSales: signedHalalasSchema, orders: count }),
  /**
   * Today's top DASHBOARD_TOP_ITEMS items by qty (net of refunds) DESC, then total DESC, itemId
   * ASC; only qty > 0. Current item names.
   */
  topItems: z
    .array(
      z.object({
        itemId: uuidSchema,
        nameAr: z.string(),
        nameEn: z.string(),
        qty: z.number().int().positive(),
        total: signedHalalasSchema,
      }),
    )
    .max(DASHBOARD_TOP_ITEMS),
  /** today − 6 … today ascending, zero-filled (length DASHBOARD_TREND_DAYS). */
  trend: z
    .array(
      z.object({ businessDate: calendarDateSchema, netSales: signedHalalasSchema, orders: count }),
    )
    .length(DASHBOARD_TREND_DAYS),
  /** Shifts with status 'open' in scope (server's view; devices may be offline). */
  openShifts: count,
  /**
   * M13 (#152): today per branch, only for the consolidated view (branchId null). One row per live
   * branch (active or not), ordered by code, zero-filled; figures as `today` (netSales = sales −
   * refunds, orders = simplified invoices). Σ rows = `today`. Omitted (or []) when scoped to one
   * branch. Optional so pre-M13 servers stay valid.
   */
  byBranch: z
    .array(
      reportBranchSchema.extend({
        netSales: signedHalalasSchema,
        orders: count,
        openShifts: count,
      }),
    )
    .optional(),
});
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;
