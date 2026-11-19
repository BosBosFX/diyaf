export const VAT_RATE_BP = 1500;
export const ROLES = ['owner', 'admin', 'manager', 'cashier', 'kitchen'] as const;
export type Role = (typeof ROLES)[number];
export const DEVICE_TYPES = ['pos', 'kds'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];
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

export const CURRENCY = 'SAR';
/** Tenant default; business dates and receipt times are computed in the tenant's timezone. */
export const DEFAULT_TIMEZONE = 'Asia/Riyadh';
