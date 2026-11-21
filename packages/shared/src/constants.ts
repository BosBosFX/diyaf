export const VAT_RATE_BP = 1500;
export const ROLES = ['owner', 'admin', 'manager', 'cashier', 'kitchen'] as const;
export type Role = (typeof ROLES)[number];
export const DEVICE_TYPES = ['pos', 'kds'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];
/**
 * M6 X5 (decisions #134, #136): device codes starting with 'H' are reserved for the seed-only
 * "demo history" POS device (H01). Real registration only ever assigns 'P##'/'K##', so the prefix
 * alone tells the back office to label it; no DTO field or DB column.
 */
export const DEMO_HISTORY_DEVICE_PREFIX = 'H';
/** True for a reserved demo-history device code ('H' + two digits, e.g. 'H01'). */
export function isDemoHistoryDeviceCode(code: string): boolean {
  return /^H\d{2}$/.test(code);
}
export const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];
export const ORDER_STATUSES = ['open', 'held', 'billed', 'paid', 'cancelled', 'refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const KITCHEN_STATUSES = ['pending', 'new', 'preparing', 'ready'] as const;
export type KitchenStatus = (typeof KITCHEN_STATUSES)[number];
export const PAYMENT_METHODS = ['cash', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const INVOICE_TYPES = ['simplified', 'credit_note'] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];
export const MODIFIER_SELECTIONS = ['single', 'multi'] as const;
export type ModifierSelection = (typeof MODIFIER_SELECTIONS)[number];
/** base64(hex(sha256('0'))) — ZATCA first previous-invoice-hash. */
export const DEFAULT_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

// ───────────────────────────── M2 (sales) ─────────────────────────────
// The lists below mirror apps/api/src/db/schema/_enums.ts (test/enums.test.ts should cover them).

export const PAYMENT_KINDS = ['payment', 'refund'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
/** percent → value in basis points (1..10000); amount → value in halalas (> 0). */
export const DISCOUNT_TYPES = ['percent', 'amount'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];
export const SHIFT_STATUSES = ['open', 'closed'] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];
export const CASH_MOVEMENT_TYPES = ['in', 'out'] as const;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];
/** invoices.hash_scheme values a device may send. Phase 2 adds 'ubl-xml-v1'. */
export const HASH_SCHEMES = ['json-v1'] as const;
export type HashScheme = (typeof HASH_SCHEMES)[number];

/** Orders that are not finished: they occupy a table and block shift close (ARCHITECTURE §5.4). */
export const ACTIVE_ORDER_STATUSES = ['open', 'held', 'billed'] as const;
export type ActiveOrderStatus = (typeof ACTIVE_ORDER_STATUSES)[number];
/** Statuses an `order.upsert` op may carry (paid → order.settle, refunded → order.refund). */
export const UPSERT_ORDER_STATUSES = ['open', 'held', 'billed', 'cancelled'] as const;
export type UpsertOrderStatus = (typeof UPSERT_ORDER_STATUSES)[number];

/** Roles whose PIN can approve a discount above the threshold or a refund. */
export const APPROVER_ROLES = ['owner', 'admin', 'manager'] as const satisfies readonly Role[];
/** Roles that may sell on a POS device (open shift, orders, payments). */
export const POS_ROLES = [
  'owner',
  'admin',
  'manager',
  'cashier',
] as const satisfies readonly Role[];

// ───────────────────────────── M3 (KDS, shifts) ─────────────────────────────

/**
 * Roles whose user id may change kitchen status (POST /kds/tickets/:orderId/status, `userId` in
 * the body, checked by the server). Cashiers cannot bump tickets.
 */
export const KDS_ROLES = [
  'owner',
  'admin',
  'manager',
  'kitchen',
] as const satisfies readonly Role[];
/** X = mid-shift report (computed live, not stored); Z = closing report (stored as shifts.z_summary). */
export const SHIFT_REPORT_KINDS = ['x', 'z'] as const;
export type ShiftReportKind = (typeof SHIFT_REPORT_KINDS)[number];

// ───────────────────────────── M4 (accounting, reports) ─────────────────────────────
// The first three lists mirror apps/api/src/db/schema/_enums.ts (enums.test.ts covers them).

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
/**
 * journal_entries.source_type. M4.0 adds 'shift_open' (opening float into the drawer) and
 * 'shift_close' (counted cash handed over from the drawer), decision #99. M4.5 adds
 * 'opening_balance' (opening balances of the main cash box and bank against opening_equity, #112).
 */
export const JOURNAL_SOURCE_TYPES = [
  'sale',
  'refund',
  'cash_in',
  'cash_out',
  'shift_open',
  'shift_close',
  'shift_variance',
  'expense',
  'reversal',
  'opening_balance',
] as const;
export type JournalSourceType = (typeof JOURNAL_SOURCE_TYPES)[number];
/** expenses.paid_from: 'cash' credits petty_cash (the main cash box), 'bank' credits bank. */
export const PAID_FROM = ['cash', 'bank'] as const;
export type PaidFrom = (typeof PAID_FROM)[number];

/** Back-office report ids = the `:report` path segment of GET /reports/:report and the web route. */
export const REPORT_KINDS = [
  'sales-summary',
  'sales-by-item',
  'sales-by-category',
  'payment-methods',
  'vat-return',
  'journal',
  'trial-balance',
  'profit-loss',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
/** Max inclusive length of a report's from..to range, in days. */
export const REPORT_MAX_DAYS = 366;
/**
 * Roles allowed (with amr=pwd) on the dashboard, expenses, GET /accounts, GET /reports/meta and
 * every report kind EXCEPT the accounting ones below.
 */
export const REPORT_ROLES = ['owner', 'admin', 'manager'] as const satisfies readonly Role[];
/** Journal-based reports: owner|admin only (user decision 2026-11-19, decision #110). */
export const ACCOUNTING_REPORT_KINDS = [
  'journal',
  'trial-balance',
  'profit-loss',
] as const satisfies readonly ReportKind[];
export type AccountingReportKind = (typeof ACCOUNTING_REPORT_KINDS)[number];
export const ACCOUNTING_REPORT_ROLES = ['owner', 'admin'] as const satisfies readonly Role[];
/** Roles allowed per report kind (server route guards, web nav/report picker/route guard). */
export const REPORT_KIND_ROLES: Record<ReportKind, readonly Role[]> = {
  'sales-summary': REPORT_ROLES,
  'sales-by-item': REPORT_ROLES,
  'sales-by-category': REPORT_ROLES,
  'payment-methods': REPORT_ROLES,
  'vat-return': REPORT_ROLES,
  journal: ACCOUNTING_REPORT_ROLES,
  'trial-balance': ACCOUNTING_REPORT_ROLES,
  'profit-loss': ACCOUNTING_REPORT_ROLES,
};

export const CURRENCY = 'SAR';
/** Tenant default; business dates and receipt times are computed in the tenant's timezone. */
export const DEFAULT_TIMEZONE = 'Asia/Riyadh';
