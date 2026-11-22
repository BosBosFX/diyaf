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
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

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
] as const;
export type ConflictReason = (typeof CONFLICT_REASONS)[number];
export type ConflictDetails =
  | {
      reason: 'has_dependants';
      /**
       * `orders` (M2): live open|held|billed orders on a table being deleted.
       * M13 branch deactivation: `devices` = live, non-revoked devices of the branch; `shifts` =
       * its open shifts.
       */
      dependants: Partial<Record<'items' | 'devices' | 'tables' | 'orders' | 'shifts', number>>;
    }
  | { reason: 'duplicate'; field: string }
  | { reason: 'id_exists' }
  | { reason: 'last_owner' }
  | { reason: 'order_cancelled' }
  | { reason: 'last_branch' };

export const FORBIDDEN_REASONS = [
  'self_change', // delete/deactivate yourself, or change your own role/branch
  'role_hierarchy', // an admin touching an owner/admin, or granting owner/admin
  'branch_scope', // a branch-bound user addressing another branch
  'tenant_settings', // a branch-bound admin editing the tenant section of /settings
  'user_not_allowed', // M3: body userId not a live, active KDS_ROLES user of the device's branch
  'tenant_scope', // M13 (#144): a branch-bound user writing a tenant-level resource (menu, stations, uploads, branches)
] as const;
export type ForbiddenReason = (typeof FORBIDDEN_REASONS)[number];
export type ForbiddenDetails = { reason: ForbiddenReason };

/** VALIDATION_FAILED details from POST /uploads (not zod issues). */
export type UploadErrorDetails =
  | { reason: 'missing_file' }
  | { reason: 'too_large'; maxBytes: number }
  | { reason: 'unsupported_type' };
