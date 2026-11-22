// Value lists for CHECK constraints. Duplicated from @diyaf/shared on purpose (schema must not import it);
// test/enums.test.ts asserts they stay equal.
export const ROLES = ['owner', 'admin', 'manager', 'cashier', 'kitchen'] as const;
export const DEVICE_TYPES = ['pos', 'kds'] as const;
export const TENANT_STATUSES = ['active', 'suspended'] as const;
export const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'] as const;
export const ORDER_STATUSES = ['open', 'held', 'billed', 'paid', 'cancelled', 'refunded'] as const;
export const KITCHEN_STATUSES = ['pending', 'new', 'preparing', 'ready'] as const;
export const PAYMENT_METHODS = ['cash', 'card'] as const;
export const PAYMENT_KINDS = ['payment', 'refund'] as const;
export const INVOICE_TYPES = ['simplified', 'credit_note'] as const;
export const DISCOUNT_TYPES = ['percent', 'amount'] as const;
export const SHIFT_STATUSES = ['open', 'closed'] as const;
export const CASH_MOVEMENT_TYPES = ['in', 'out'] as const;
export const MODIFIER_SELECTIONS = ['single', 'multi'] as const;
export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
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
export const PAID_FROM = ['cash', 'bank'] as const;
export const SYNC_OP_STATUSES = ['applied', 'stale', 'rejected'] as const;
/** M14 (#157): platform_audit_log.action; mirrors shared PLATFORM_AUDIT_ACTIONS. */
export const PLATFORM_AUDIT_ACTIONS = [
  'admin.bootstrap',
  'admin.cli_password_reset',
  'admin.login',
  'admin.login_failed',
  'admin.logout',
  'admin.password_change',
  'tenant.list',
  'tenant.view',
  'tenant.usage_view',
  'tenant.create',
  'tenant.update',
  'tenant.logo_upload',
  'tenant.suspend',
  'tenant.reactivate',
  'tenant.owner_password_reset',
  'audit.list',
] as const;
export const PLATFORM_AUDIT_TARGET_TYPES = ['tenant', 'user', 'platform_admin'] as const;
