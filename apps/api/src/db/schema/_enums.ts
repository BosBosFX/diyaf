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
  // M16 (§21.5, #186)
  'ai.config_view',
  'ai.settings_update',
  'ai.provider_create',
  'ai.provider_update',
  'ai.provider_delete',
  'ai.provider_key_set',
  'ai.provider_key_clear',
  'ai.provider_verify',
  'ai.model_create',
  'ai.model_update',
  'ai.model_delete',
  'ai.usage_view',
  'ai.master_key_rotate',
  'tenant.ai_view',
  'tenant.ai_update',
] as const;
export const PLATFORM_AUDIT_TARGET_TYPES = [
  'tenant',
  'user',
  'platform_admin',
  'ai_provider',
  'ai_model',
  'ai_settings',
] as const;
/** M16 (§21.6): mirror the shared AI_* lists. */
export const AI_ADAPTERS = ['openai', 'fake'] as const;
export const AI_REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high'] as const;
export const AI_USAGE_KINDS = ['ask', 'insight'] as const;
export const AI_USAGE_OUTCOMES = ['ok', 'error', 'cancelled'] as const;
export const AI_INSIGHT_STATUSES = ['generating', 'ready', 'failed'] as const;
export const AI_ERROR_KINDS = [
  'auth',
  'permission',
  'rate_limited',
  'quota_exhausted',
  'unavailable',
  'timeout',
  'content_filtered',
  'refusal',
  'context_too_long',
  'bad_request',
  'model_not_found',
  'not_configured',
  'cancelled',
  'unknown',
] as const;
