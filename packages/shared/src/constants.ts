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

// ───────────────────────────── M14 Go-live (ARCHITECTURE §20) ─────────────────────────────

/** tenants.status (mirrored in apps/api/src/db/schema/_enums.ts). Suspended = data kept, all access refused (#158). */
export const TENANT_STATUSES = ['active', 'suspended'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/**
 * Which deployment this process belongs to (env `DEPLOY_ENV`, #164). `demo` keeps `demo:reset`;
 * `production` refuses it and the demo seed. Required when NODE_ENV=production.
 */
export const DEPLOY_ENVS = ['development', 'demo', 'production'] as const;
export type DeployEnv = (typeof DEPLOY_ENVS)[number];

/**
 * platform_audit_log.action (mirrored in _enums.ts, #157). Every platform route writes exactly one
 * row; the CLI writes `admin.bootstrap` / `admin.cli_password_reset`.
 */
export const PLATFORM_AUDIT_ACTIONS = [
  'admin.bootstrap', // CLI: first admin created from env
  'admin.cli_password_reset', // CLI: admin password reset from env
  'admin.login',
  'admin.login_failed', // wrong password, unknown email (actor null) or locked account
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
  // M16 (ARCHITECTURE §21.5, #186): AI console. Reads audited in onSend, writes in their txn.
  'ai.config_view',
  'ai.settings_update',
  'ai.provider_create',
  'ai.provider_update',
  'ai.provider_delete',
  'ai.provider_key_set', // after: { keySet, last4, fingerprint } only, never the key
  'ai.provider_key_clear',
  'ai.provider_verify',
  'ai.model_create',
  'ai.model_update', // before/after include the three prices
  'ai.model_delete',
  'ai.usage_view',
  'ai.master_key_rotate', // CLI (actor 'cli'): re-encrypt every stored key under the active master key
  'tenant.ai_view',
  'tenant.ai_update',
] as const;
export type PlatformAuditAction = (typeof PLATFORM_AUDIT_ACTIONS)[number];

/** platform_audit_log.target_type (mirrored in _enums.ts). M16 adds the three ai_* values. */
export const PLATFORM_AUDIT_TARGET_TYPES = [
  'tenant',
  'user',
  'platform_admin',
  'ai_provider',
  'ai_model',
  'ai_settings',
] as const;
export type PlatformAuditTargetType = (typeof PLATFORM_AUDIT_TARGET_TYPES)[number];

/** Defaults written by tenant provisioning (POST /platform/tenants, #156). Not editable here. */
export const NEW_TENANT_DEFAULTS = {
  timezone: DEFAULT_TIMEZONE,
  currency: CURRENCY,
  discountApprovalBp: 1000,
  receiptFooterAr: 'شكراً لزيارتكم',
  receiptFooterEn: 'Thank you for visiting',
  /** One kitchen station so KDS routing works out of the box. */
  station: { nameAr: 'المطبخ', nameEn: 'Kitchen' },
  /** The first branch's code (branch codes are server-assigned, #149). */
  firstBranchCode: 'B01',
} as const;

/** Lifetime of a console-issued temporary tenant password (create tenant / owner reset, #156). */
export const TEMP_PASSWORD_TTL_HOURS = 72;

// ───────────────────────────── M16 AI assistant «اسأل ضياف» (ARCHITECTURE §21) ─────────────────────────────
// The value lists marked (enum) are mirrored in apps/api/src/db/schema/_enums.ts (enums.test.ts).

/** Who may use the assistant and the insight card (amr=pwd). Same as reports (#98, #144); #181. */
export const AI_ROLES = REPORT_ROLES;

/** (enum) ai_providers.adapter: which adapter in the gateway registry serves the provider (#175). */
export const AI_ADAPTERS = ['openai', 'fake'] as const;
export type AiAdapter = (typeof AI_ADAPTERS)[number];

/** (enum) ai_models.reasoning_effort; null = the provider default. */
export const AI_REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high'] as const;
export type AiReasoningEffort = (typeof AI_REASONING_EFFORTS)[number];

/** (enum) ai_usage.kind. */
export const AI_USAGE_KINDS = ['ask', 'insight'] as const;
export type AiUsageKind = (typeof AI_USAGE_KINDS)[number];

/** (enum) ai_usage.outcome: one row per provider call (= one gateway step, #184). */
export const AI_USAGE_OUTCOMES = ['ok', 'error', 'cancelled'] as const;
export type AiUsageOutcome = (typeof AI_USAGE_OUTCOMES)[number];

/** (enum) ai_insights.status. */
export const AI_INSIGHT_STATUSES = ['generating', 'ready', 'failed'] as const;
export type AiInsightStatus = (typeof AI_INSIGHT_STATUSES)[number];

/**
 * (enum) Gateway error taxonomy (#177), stored in ai_usage.error_kind and
 * ai_providers.last_error_kind. Mirrors `AiErrorKind` in packages/ai-gateway/src/types.ts.
 */
export const AI_ERROR_KINDS = [
  'auth', // key missing/invalid/revoked at the provider
  'permission', // key valid but not allowed for this model/feature
  'rate_limited', // provider 429 (requests or tokens per minute)
  'quota_exhausted', // provider billing quota / credit exhausted
  'unavailable', // provider 5xx, network failure, overloaded
  'timeout', // first byte, idle or total timeout
  'content_filtered', // provider safety system stopped the output
  'refusal', // the model refused (refusal content part)
  'context_too_long', // input over the model's context window
  'bad_request', // our request was rejected (schema, params): a bug
  'model_not_found', // the configured model id does not exist for this key
  'not_configured', // no credentials / adapter unknown / provider disabled
  'cancelled', // the caller aborted (client disconnected)
  'unknown',
] as const;
export type AiErrorKindValue = (typeof AI_ERROR_KINDS)[number];

/** Hard limits of the assistant (server-enforced; the web mirrors the input ones). §21.3, #180. */
export const AI_LIMITS = {
  /** Question text, after trim. */
  questionMaxChars: 500,
  /** History messages sent by the client (= 6 user/assistant turns). Older ones are dropped by the client. */
  historyMaxMessages: 12,
  historyTextMaxChars: 2000,
  /** Provider calls per ask (tool rounds + the final answer). The last allowed step runs with toolChoice 'none'. */
  maxSteps: 5,
  /** Tool calls executed per step; extra calls get a `too_many_calls` tool error. */
  maxToolCallsPerStep: 4,
  maxToolCallsPerAsk: 8,
  maxChartsPerAsk: 2,
  /** Per tool execution (read-only transaction with statement_timeout). */
  toolTimeoutMs: 5_000,
  /** Whole ask, wall clock, from the first byte of the response. */
  askTimeoutMs: 60_000,
  /** Gateway: no first event from the provider within this → timeout (retryable). */
  stepFirstByteTimeoutMs: 20_000,
  /** Gateway: gap between two provider stream events. */
  stepIdleTimeoutMs: 30_000,
  /** JSON string of one tool result sent to the model; rows are trimmed to fit (`truncated: true`). */
  toolResultMaxChars: 8_000,
  chartMaxPoints: 31,
  /** Gateway retries before the first streamed event only (never after text started). */
  providerRetries: 2,
  maxConcurrentAsksPerUser: 1,
  maxConcurrentAsksPerTenant: 3,
  /** SSE heartbeat comment interval on POST /ai/ask. */
  pingIntervalMs: 15_000,
  /** Insight text sizes (zod-validated model output). */
  insightTitleMaxChars: 80,
  insightBodyMaxChars: 320,
} as const;

/** USD money (platform side only, never shown to tenants): integer micro-dollars, µUSD (#183). */
export const USD_MICROS_PER_USD = 1_000_000;
/** Token prices are integer µUSD per 1,000,000 tokens. */
export const AI_PRICE_TOKENS_UNIT = 1_000_000;

/** Seeded / fallback platform AI settings (#183, #185). */
export const AI_DEFAULTS = {
  /** $5.00 per tenant per month. */
  monthlyCapMicros: 5_000_000,
  /** Owner-facing "warning" from 80 % of the cap. */
  warnThresholdBp: 8_000,
  maxOutputTokens: 1_200,
  /** A failed insight is retried on a later GET after this delay. */
  insightRetryMinutes: 15,
  /** Poll interval the web uses while an insight is `pending`. */
  insightPendingPollMs: 3_000,
} as const;

/** Bump whenever the system prompt, tool descriptions or the insight prompt change (#188). */
export const AI_PROMPT_VERSION = 1;

/** Weeks start on Sunday in KSA: `this_week` / `last_week` periods (#179). 0 = Sunday … 6 = Saturday. */
export const AI_WEEK_START_DAY = 0;

/** The insight needs at least this many days with any invoice in scope, else `no_data` (#185). */
export const AI_INSIGHT_MIN_HISTORY_DAYS = 7;
