import { z } from 'zod';

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'INVALID_CREDENTIALS',
  'FORBIDDEN',
  'TENANT_MISMATCH',
  'DEVICE_REVOKED',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL',
  /**
   * M14 (#158): the tenant is suspended. 403, not 401: the credential is valid, so a device must
   * KEEP its binding and outbox (a 401 would trigger the #118 unbind). Sent to password login (after
   * the password matched), refresh, PIN login, every user-token and device-token request.
   */
  'TENANT_SUSPENDED',
  /**
   * M14 (#160): the actor's branch is deactivated: a branch-bound user (login, refresh, PIN, any
   * request) or a device of that branch. 403 for the same reason as TENANT_SUSPENDED. Tenant-wide
   * users are never affected. TENANT_SUSPENDED wins when both apply.
   */
  'BRANCH_INACTIVE',
  /**
   * M16 (§21.4, #187): the platform switched the assistant off for this tenant (or the tenant has
   * no AI config and new tenants are off). 403. The web hides the launcher and the insight card.
   */
  'AI_DISABLED',
  /**
   * M16: the assistant cannot run: no effective model, model/provider disabled or deleted, no key,
   * operator kill switch (AI_ENABLED=false), or (platform routes) no master key to store a key.
   * 503. details: AiNotConfiguredDetails.
   */
  'AI_NOT_CONFIGURED',
  /** M16 (#183): the tenant's monthly AI cap is used up. 429. details: AiQuotaDetails. */
  'AI_QUOTA_REACHED',
  /**
   * M16 (#177): the provider failed (after the gateway's retries). 502. details: AiProviderErrorDetails.
   * Never carries provider text (it may echo part of a key).
   */
  'AI_PROVIDER_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** M14: codes that mean "valid credential, access blocked; keep local data, wait" (#159). */
export const ACCESS_BLOCKED_CODES = ['TENANT_SUSPENDED', 'BRANCH_INACTIVE'] as const;
export type AccessBlockedCode = (typeof ACCESS_BLOCKED_CODES)[number];

export const ERROR_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  TENANT_MISMATCH: 403,
  DEVICE_REVOKED: 401,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  TENANT_SUSPENDED: 403,
  BRANCH_INACTIVE: 403,
  AI_DISABLED: 403,
  AI_NOT_CONFIGURED: 503,
  AI_QUOTA_REACHED: 429,
  AI_PROVIDER_ERROR: 502,
};

export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

/**
 * `error.details` shapes (M1). The UI picks its i18n message from `reason`.
 * VALIDATION_FAILED keeps the zod-style `issues[]` ({ path, message }) for field errors, including
 * server-side merged-state checks (e.g. message 'password_required' at path ['password']).
 */
export type VersionConflictDetails = {
  currentVersion: number;
  /** Only for PATCH /settings: which section was stale. */
  section?: 'tenant' | 'branch';
};

export const CONFLICT_REASONS = [
  'has_dependants', // delete blocked by live rows that reference this one
  'duplicate', // unique field taken (users.email, tables.name per branch)
  'id_exists', // POST with a client id that already exists
  'last_owner', // would leave the tenant without an active owner
  'order_cancelled', // M3: kitchen status change on a cancelled order
  'last_branch', // M13: deactivating the tenant's last active branch
  'stale_opening_balance', // M14 (#161): PUT /opening-balances replacesEntryId ≠ the branch's current entry
] as const;
export type ConflictReason = (typeof CONFLICT_REASONS)[number];
export type ConflictDetails =
  | {
      reason: 'has_dependants';
      /**
       * `orders` (M2): live open|held|billed orders on a table being deleted.
       * M13 branch deactivation: `shifts` = its open shifts. M14 (#160, amends #149): devices no
       * longer block a deactivation (they are blocked with BRANCH_INACTIVE instead), so the branch
       * PATCH sends only `shifts`; the `devices` key stays in the type for compatibility.
       */
      /**
       * M16 (§21.5): deleting an AI model or provider still in use: `tenants` = tenant overrides
       * pointing at it (or at one of the provider's models), `defaultModel` = 1 when it is (or
       * contains) the platform default model.
       */
      dependants: Partial<
        Record<
          'items' | 'devices' | 'tables' | 'orders' | 'shifts' | 'tenants' | 'defaultModel',
          number
        >
      >;
    }
  | { reason: 'duplicate'; field: string }
  | { reason: 'id_exists' }
  | { reason: 'last_owner' }
  | { reason: 'order_cancelled' }
  | { reason: 'last_branch' }
  | { reason: 'stale_opening_balance'; currentEntryId: string | null };

export const FORBIDDEN_REASONS = [
  'self_change', // delete/deactivate yourself, or change your own role/branch
  'role_hierarchy', // an admin touching an owner/admin, or granting owner/admin
  'branch_scope', // a branch-bound user addressing another branch
  'tenant_settings', // a branch-bound admin editing the tenant section of /settings
  'user_not_allowed', // M3: body userId not a live, active KDS_ROLES user of the device's branch
  'tenant_scope', // M13 (#144): a branch-bound user writing a tenant-level resource (menu, stations, uploads, branches)
  'password_change_required', // M14 (#165): a `pwc` token on any route but /auth/me, change-password, refresh, logout
] as const;
export type ForbiddenReason = (typeof FORBIDDEN_REASONS)[number];
export type ForbiddenDetails = { reason: ForbiddenReason };

// ───────────────────────────── M16 AI error details (§21.4) ─────────────────────────────

/** AI_NOT_CONFIGURED details. Tenants see a generic "temporarily unavailable" for every reason. */
export const AI_NOT_CONFIGURED_REASONS = [
  'no_model', // no tenant override and no platform default model
  'model_disabled', // the effective model is disabled or deleted
  'provider_disabled', // its provider is disabled or deleted
  'no_key', // the provider's adapter needs a key and none is stored
  'operator_disabled', // env AI_ENABLED=false (kill switch)
  'master_key_missing', // platform: PUT key without AI_MASTER_KEYS / AI_MASTER_KEY_ACTIVE
] as const;
export type AiNotConfiguredReason = (typeof AI_NOT_CONFIGURED_REASONS)[number];
export type AiNotConfiguredDetails = { reason: AiNotConfiguredReason };

/** AI_QUOTA_REACHED details: no USD amount is ever sent to a tenant (#183). */
export type AiQuotaDetails = {
  /** First day of the next month in the tenant's timezone, 'YYYY-MM-DD'. */
  resetsOn: string;
};

/**
 * AI_PROVIDER_ERROR details (tenant routes): the gateway kind collapsed for the owner.
 * auth/permission/quota_exhausted/model_not_found/bad_request/unknown → 'failed' (a platform
 * problem; the console shows the real kind on the provider row).
 */
export const AI_PROVIDER_ERROR_KINDS = [
  'unavailable',
  'rate_limited',
  'timeout',
  'refusal',
  'content_filtered',
  'context_too_long',
  'failed',
] as const;
export type AiProviderErrorKind = (typeof AI_PROVIDER_ERROR_KINDS)[number];
export type AiProviderErrorDetails = {
  kind: AiProviderErrorKind;
  /** True when asking again later may work (unavailable, rate_limited, timeout). */
  retryable: boolean;
};

/** RATE_LIMITED details on POST /ai/ask (§21.8). */
export type AiRateLimitDetails = {
  reason: 'ai_rate_limit' | 'ai_busy';
  /** Seconds until a new ask may start (ai_rate_limit only). */
  retryAfterS?: number;
};

/** VALIDATION_FAILED details from POST /uploads (not zod issues). */
export type UploadErrorDetails =
  | { reason: 'missing_file' }
  | { reason: 'too_large'; maxBytes: number }
  | { reason: 'unsupported_type' };
