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
      dependants: Partial<Record<'items' | 'devices' | 'tables' | 'orders' | 'shifts', number>>;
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

/** VALIDATION_FAILED details from POST /uploads (not zod issues). */
export type UploadErrorDetails =
  | { reason: 'missing_file' }
  | { reason: 'too_large'; maxBytes: number }
  | { reason: 'unsupported_type' };
