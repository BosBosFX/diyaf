import { z } from 'zod';
import {
  JOURNAL_SOURCE_TYPES,
  PAYMENT_METHODS,
  REPORT_MAX_DAYS,
  type ReportKind,
} from '../constants';
import { accountTypeSchema } from './accounts';
import {
  businessDateDayNumber,
  calendarDateSchema,
  halalasSchema,
  isoDateTimeSchema,
  paginationQuerySchema,
  uuidSchema,
} from './common';
import { signedHalalasSchema } from './shift-report';

/*
 * Back-office reports (M4.0). ARCHITECTURE §13.3.
 * GET /reports/<kind>?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId= — user JWT, amr=pwd,
 * owner|admin|manager (REPORT_ROLES). Online-only (never cached in Dexie).
 *
 * Dates are BUSINESS dates (the shift's date, §5.4.2), inclusive on both ends; to − from + 1 ≤
 * REPORT_MAX_DAYS. Branch scope (decision #98): a tenant-wide actor (auth.branchId null) gets all
 * branches combined, or one branch with ?branchId= (assertOwned → 404); a branch-bound actor
 * (any role, e.g. a manager) is locked to auth.branchId: absent/equal → own branch, another →
 * 403 FORBIDDEN { reason: 'branch_scope' }.
 *
 * Data sources (decision #103):
 *   operational tables (invoices, order_lines, payments, expenses): sales-summary, sales-by-item,
 *     sales-by-category, payment-methods, vat-return, dashboard;
 *   journal (journal_entries + journal_lines): journal, trial-balance, profit-loss.
 * Every document is counted on its OWN business date (a credit note on the date it was issued).
 * All money is integer halalas; "signed" fields may be negative (refunds exceed sales).
 * The DTO body of each report is assembled by the shared builders in shared/reports (server
 * passes SQL aggregates in); the web renders it and builds CSV client-side (no extra endpoints).
 */

const count = z.number().int().nonnegative();
const money = halalasSchema;
const signed = signedHalalasSchema;

// ───────────────────────────── query ─────────────────────────────

const rangeShape = {
  from: calendarDateSchema,
  to: calendarDateSchema,
  branchId: uuidSchema.optional(),
};

/** from ≤ to ('from_after_to' at ['to']); to − from + 1 ≤ REPORT_MAX_DAYS ('range_too_long' at ['to']). */
type Ctx = { addIssue: (issue: { code: 'custom'; message: string; path?: PropertyKey[] }) => void };
function refineRange(q: { from: string; to: string }, ctx: Ctx): void {
  const a = businessDateDayNumber(q.from);
  const b = businessDateDayNumber(q.to);
  if (Number.isNaN(a) || Number.isNaN(b)) return; // calendarDateSchema already failed
  if (a > b) ctx.addIssue({ code: 'custom', path: ['to'], message: 'from_after_to' });
  else if (b - a + 1 > REPORT_MAX_DAYS)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'range_too_long' });
}

/** Every report except journal. */
export const reportQuerySchema = z.object(rangeShape).superRefine(refineRange);
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const journalSourceTypeSchema = z.enum(JOURNAL_SOURCE_TYPES);

/**
 * GET /reports/journal: + sourceType (exact), accountId (entries having ≥ 1 line on it), limit
 * (1..200, default 50), cursor. Order: entry_date ASC, id ASC; cursor 'v1:<entryDate>:<id>' of the
 * last item (opaque; malformed → 400). The CSV export walks every page.
 */
export const journalQuerySchema = paginationQuerySchema
  .extend({
    ...rangeShape,
    sourceType: journalSourceTypeSchema.optional(),
    accountId: uuidSchema.optional(),
  })
  .superRefine(refineRange);
export type JournalQuery = z.infer<typeof journalQuerySchema>;

// ───────────────────────────── header + meta ─────────────────────────────

export const reportBranchSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
});
export type ReportBranch = z.infer<typeof reportBranchSchema>;

/** Echoed on every report (print header, CSV file name). */
export const reportHeaderSchema = z.object({
  from: calendarDateSchema,
  to: calendarDateSchema,
  /** The effective scope: null = all branches combined (tenant-wide actor without ?branchId=). */
  branchId: uuidSchema.nullable(),
  branch: reportBranchSchema.nullable(),
  /** Server clock. */
  generatedAt: isoDateTimeSchema,
  currency: z.literal('SAR'),
});
export type ReportHeader = z.infer<typeof reportHeaderSchema>;

/**
 * GET /reports/meta (same auth): what the filter bar may offer.
 * branches: tenant-wide actor → every live branch (active or not) by code; branch-bound → its own.
 * today = businessDateOf(now, tenant.timezone) (defaults: from = first day of today's month, to = today).
 */
export const reportsMetaSchema = z.object({
  branches: z.array(reportBranchSchema),
  /** true iff the actor is tenant-wide (may pick "all branches"). */
  canSelectAll: z.boolean(),
  /** auth.branchId for a branch-bound actor (the UI shows it read-only); else null. */
  lockedBranchId: uuidSchema.nullable(),
  today: calendarDateSchema,
  timezone: z.string(),
});
export type ReportsMeta = z.infer<typeof reportsMetaSchema>;

// ───────────────────────────── sales-summary ─────────────────────────────

/**
 * One business date. Sales = simplified invoices dated that day; refunds = credit notes dated
 * that day (whatever the original's date).
 */
const salesFigures = {
  /** Simplified invoices. */
  invoiceCount: count,
  /** Σ grossTotal (VAT-inclusive, before discounts). */
  gross: money,
  /** Σ discountTotal. */
  discounts: money,
  /** Σ total (VAT-inclusive) = gross − discounts. */
  sales: money,
  /** Credit notes. */
  refundCount: count,
  /** Σ credit-note total (VAT-inclusive). */
  refunds: money,
  /** sales − refunds (VAT-inclusive). */
  netSales: signed,
  /** Σ invoice vatTotal − Σ credit-note vatTotal. */
  vat: signed,
  /** Σ invoice netTotal − Σ credit-note netTotal (excl. VAT); netSales = netExVat + vat. */
  netExVat: signed,
  /** roundHalfUpDiv(sales, invoiceCount); 0 when no invoices (refunds not netted, decision #105). */
  averageTicket: money,
};
export const salesSummaryDaySchema = z.object({
  businessDate: calendarDateSchema,
  ...salesFigures,
});
export type SalesSummaryDay = z.infer<typeof salesSummaryDaySchema>;
export const salesSummaryReportSchema = z.object({
  header: reportHeaderSchema,
  /** Every date from..to ascending, zero-filled (length = to − from + 1). */
  days: z.array(salesSummaryDaySchema),
  /** Field-wise Σ of days (averageTicket recomputed from the totals). */
  totals: z.object(salesFigures),
});
export type SalesSummaryReport = z.infer<typeof salesSummaryReportSchema>;

// ───────────────────────────── sales-by-item / sales-by-category ─────────────────────────────

/**
 * Line figures NET OF REFUNDS: X = Σ over lines of simplified invoices dated in range − Σ over
 * the same order's lines for credit notes dated in range (full refunds: a credit note's lines are
 * its order's live lines). gross includes modifiers; discounts = lineDiscount + orderDiscountShare.
 * Σ total over all rows = sales-summary totals.netSales for the same query.
 */
const lineFigures = {
  soldQty: count,
  refundedQty: count,
  /** soldQty − refundedQty. */
  qty: z.number().int(),
  gross: signed,
  discounts: signed,
  /** VAT-inclusive. */
  total: signed,
  vat: signed,
  net: signed,
  /**
   * roundHalfUpDiv(total × 10000, totals.total) when both > 0, else 0 (basis points of the total),
   * clamped to 10000 by the builder: a row can exceed the whole when other rows are net negative
   * (refunds of earlier sales in the range). The 10000 cap below is intentional.
   */
  shareBp: z.number().int().min(0).max(10_000),
};
const lineTotals = z.object({
  qty: z.number().int(),
  gross: signed,
  discounts: signed,
  total: signed,
  vat: signed,
  net: signed,
});

/** Names are the item's/category's CURRENT names (soft-deleted rows included), not line snapshots. */
export const salesByItemRowSchema = z.object({
  itemId: uuidSchema,
  nameAr: z.string(),
  nameEn: z.string(),
  categoryId: uuidSchema,
  categoryNameAr: z.string(),
  categoryNameEn: z.string(),
  ...lineFigures,
});
export type SalesByItemRow = z.infer<typeof salesByItemRowSchema>;
export const salesByItemReportSchema = z.object({
  header: reportHeaderSchema,
  /** Sorted by total DESC, qty DESC, itemId ASC. Items with no line in range are absent. */
  items: z.array(salesByItemRowSchema),
  totals: lineTotals,
});
export type SalesByItemReport = z.infer<typeof salesByItemReportSchema>;

export const salesByCategoryRowSchema = z.object({
  categoryId: uuidSchema,
  nameAr: z.string(),
  nameEn: z.string(),
  /** Distinct items with lines in range. */
  itemCount: count,
  ...lineFigures,
});
export type SalesByCategoryRow = z.infer<typeof salesByCategoryRowSchema>;
export const salesByCategoryReportSchema = z.object({
  header: reportHeaderSchema,
  /** Sorted by total DESC, qty DESC, categoryId ASC. */
  categories: z.array(salesByCategoryRowSchema),
  totals: lineTotals,
});
export type SalesByCategoryReport = z.infer<typeof salesByCategoryReportSchema>;

// ───────────────────────────── payment-methods ─────────────────────────────

const paymentFigures = {
  /** kind 'payment' rows dated in range. */
  count,
  /** Σ applied amount (cash: tendered − change). */
  amount: money,
  /** kind 'refund' rows dated in range. */
  refundCount: count,
  refunds: money,
  /** amount − refunds. */
  net: signed,
};
export const paymentMethodsReportSchema = z.object({
  header: reportHeaderSchema,
  /** One row per PAYMENT_METHODS value, in that order (zero rows included). */
  methods: z
    .array(z.object({ method: z.enum(PAYMENT_METHODS), ...paymentFigures }))
    .length(PAYMENT_METHODS.length),
  /** Σ methods. totals.net = sales-summary totals.netSales (zero-total invoices have no payments). */
  totals: z.object(paymentFigures),
});
export type PaymentMethodsReport = z.infer<typeof paymentMethodsReportSchema>;

// ───────────────────────────── vat-return ─────────────────────────────

/**
 * VAT return summary from the DOCUMENTS (acceptance test: = Σ invoices/credit notes/expenses, and
 * = the vat_output/vat_input journal movements for the same range and scope).
 * MVP: every sale is standard-rated 15 % (items.vat_rate_bp is read-only 1500).
 */
export const vatReturnReportSchema = z.object({
  header: reportHeaderSchema,
  /** Simplified invoices: amount = Σ netTotal (excl. VAT), vat = Σ vatTotal. */
  sales: z.object({ count, amount: money, vat: money }),
  /** Credit notes (adjustments): same sums. */
  creditNotes: z.object({ count, amount: money, vat: money }),
  /** sales − creditNotes. */
  outputVat: z.object({ amount: signed, vat: signed }),
  /** Live expenses with vatAmount > 0 dated in range: amount = Σ netAmount, vat = Σ vatAmount. */
  purchases: z.object({ count, amount: money, vat: money }),
  /** Live expenses with vatAmount = 0 (no input VAT claimed): Σ total. Informational. */
  nonVatPurchases: z.object({ count, amount: money }),
  /** outputVat.vat − purchases.vat (positive = payable to ZATCA, negative = refundable). */
  netVatDue: signed,
});
export type VatReturnReport = z.infer<typeof vatReturnReportSchema>;

// ───────────────────────────── journal ─────────────────────────────

export const journalLineDtoSchema = z.object({
  lineNo: z.number().int().min(1),
  accountId: uuidSchema,
  accountCode: z.string(),
  accountNameAr: z.string(),
  accountNameEn: z.string(),
  debit: money,
  credit: money,
  memo: z.string().nullable(),
});
export type JournalLineDto = z.infer<typeof journalLineDtoSchema>;

export const journalEntryDtoSchema = z.object({
  id: uuidSchema,
  entryDate: calendarDateSchema,
  branchId: uuidSchema,
  branchCode: z.string(),
  sourceType: journalSourceTypeSchema,
  sourceId: uuidSchema,
  /** sale/refund: the document's invoiceNumber; else null (memo carries the reference). */
  sourceRef: z.string().nullable(),
  memo: z.string().nullable(),
  /** Σ debits = Σ credits. */
  total: money,
  reversesEntryId: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
  /** By lineNo. */
  lines: z.array(journalLineDtoSchema).min(2),
});
export type JournalEntryDto = z.infer<typeof journalEntryDtoSchema>;

export const journalReportSchema = z.object({
  header: reportHeaderSchema,
  items: z.array(journalEntryDtoSchema),
  nextCursor: z.string().nullable(),
  /** Over the WHOLE filter (all pages): entry count and Σ debit (= Σ credit). */
  totals: z.object({ entryCount: count, debit: money, credit: money }),
});
export type JournalReport = z.infer<typeof journalReportSchema>;

// ───────────────────────────── trial-balance ─────────────────────────────

/**
 * Postable accounts with any non-zero opening balance or period movement, by code.
 * opening = Σ(debit − credit) of entries dated before `from` (all history; no opening balances
 * exist in the MVP); period = movements dated from..to; closing = opening + debit − credit.
 * closingDebit = max(closing, 0), closingCredit = max(−closing, 0).
 */
export const trialBalanceRowSchema = z.object({
  accountId: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  type: accountTypeSchema,
  openingBalance: signed,
  debit: money,
  credit: money,
  closingBalance: signed,
  closingDebit: money,
  closingCredit: money,
});
export type TrialBalanceRow = z.infer<typeof trialBalanceRowSchema>;
export const trialBalanceReportSchema = z
  .object({
    header: reportHeaderSchema,
    rows: z.array(trialBalanceRowSchema),
    totals: z.object({
      debit: money,
      credit: money,
      closingDebit: money,
      closingCredit: money,
    }),
    /** debit = credit AND closingDebit = closingCredit (always true when every entry balances). */
    balanced: z.boolean(),
  })
  .superRefine((r, ctx) => {
    const ok =
      r.totals.debit === r.totals.credit && r.totals.closingDebit === r.totals.closingCredit;
    if (ok !== r.balanced)
      ctx.addIssue({ code: 'custom', path: ['balanced'], message: 'balanced_flag_mismatch' });
  });
export type TrialBalanceReport = z.infer<typeof trialBalanceReportSchema>;

// ───────────────────────────── profit-loss ─────────────────────────────

/**
 * Period movements (from..to) of revenue/expense accounts with any movement, by code.
 * Revenue rows: amount = credit − debit (contra accounts sales_discounts/sales_returns come out
 * negative). Expense rows: amount = debit − credit (cash_over_short may be negative = a gain).
 * Sections by nearest header ancestor (PNL_SECTION_HEADER_KEYS): cost_of_sales → costOfSales,
 * operating_expenses → operatingExpenses, any other expense → otherExpenses.
 */
export const pnlRowSchema = z.object({
  accountId: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  systemKey: z.string().nullable(),
  amount: signed,
});
export type PnlRow = z.infer<typeof pnlRowSchema>;
export const profitLossReportSchema = z.object({
  header: reportHeaderSchema,
  revenue: z.array(pnlRowSchema),
  /** Σ revenue (net sales excl. VAT). */
  netRevenue: signed,
  costOfSales: z.array(pnlRowSchema),
  totalCostOfSales: signed,
  /** netRevenue − totalCostOfSales. */
  grossProfit: signed,
  operatingExpenses: z.array(pnlRowSchema),
  totalOperatingExpenses: signed,
  otherExpenses: z.array(pnlRowSchema),
  totalOtherExpenses: signed,
  /** grossProfit − totalOperatingExpenses − totalOtherExpenses. */
  netProfit: signed,
});
export type ProfitLossReport = z.infer<typeof profitLossReportSchema>;

// ───────────────────────────── registry ─────────────────────────────

/** Response schema per report kind (server route registration, web data hooks). */
export const REPORT_RESPONSE_SCHEMAS = {
  'sales-summary': salesSummaryReportSchema,
  'sales-by-item': salesByItemReportSchema,
  'sales-by-category': salesByCategoryReportSchema,
  'payment-methods': paymentMethodsReportSchema,
  'vat-return': vatReturnReportSchema,
  journal: journalReportSchema,
  'trial-balance': trialBalanceReportSchema,
  'profit-loss': profitLossReportSchema,
} as const satisfies Record<ReportKind, z.ZodType>;

export type ReportResponse<K extends ReportKind> = z.infer<(typeof REPORT_RESPONSE_SCHEMAS)[K]>;
