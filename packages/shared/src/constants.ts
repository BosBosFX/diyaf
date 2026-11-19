export const VAT_RATE_BP = 1500;
export const ROLES = ['owner', 'admin', 'manager', 'cashier', 'kitchen'] as const;
export type Role = (typeof ROLES)[number];
export const DEVICE_TYPES = ['pos', 'kds'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];
export const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'] as const;
export const ORDER_STATUSES = ['open', 'held', 'billed', 'paid', 'cancelled', 'refunded'] as const;
export const KITCHEN_STATUSES = ['pending', 'new', 'preparing', 'ready'] as const;
export const PAYMENT_METHODS = ['cash', 'card'] as const;
export const INVOICE_TYPES = ['simplified', 'credit_note'] as const;
export const MODIFIER_SELECTIONS = ['single', 'multi'] as const;
export type ModifierSelection = (typeof MODIFIER_SELECTIONS)[number];
/** base64(hex(sha256('0'))) — ZATCA first previous-invoice-hash. */
export const DEFAULT_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';
