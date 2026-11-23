import { z } from 'zod';
import {
  DEPLOY_ENVS,
  PLATFORM_AUDIT_ACTIONS,
  PLATFORM_AUDIT_TARGET_TYPES,
  ROLES,
  TENANT_STATUSES,
} from '../constants';
import {
  basisPointsSchema,
  crNumberSchema,
  emailSchema,
  isoDateTimeSchema,
  calendarDateSchema,
  nameSchema,
  nullableFormat,
  nullableText,
  paginationQuerySchema,
  pageSchema,
  uuidSchema,
  vatNumberSchema,
  versionSchema,
} from './common';
import { createBranchBodySchema } from './branches';
import { uploadUrlSchema } from './uploads';

/*
 * M14 platform realm + tenant console (ARCHITECTURE §20, decisions #155–#157, #163).
 *
 * Every route below lives under /api/v1/platform and is the ONLY cross-tenant path in the API.
 * Auth: a PLATFORM access JWT (separate secret PLATFORM_JWT_SECRET, `aud: 'diyaf:platform'`,
 * no `tid`). Tenant JWTs, PIN JWTs and `dvt_` device tokens are refused with 401 UNAUTHENTICATED
 * (and a platform JWT is refused the same way on every tenant route). When env PLATFORM_HOST is
 * set, every /platform route answers 404 NOT_FOUND unless the request Host equals it (#163).
 * Every platform request writes one platform_audit_log row (#157): writes inside their
 * transaction (with before/after), reads after a 2xx response.
 * Error envelope as everywhere (§3). Lists are keyset-paginated (`v1:<last id>`, id DESC).
 */

export const deployEnvSchema = z.enum(DEPLOY_ENVS);
export const tenantStatusSchema = z.enum(TENANT_STATUSES);
export const platformAuditActionSchema = z.enum(PLATFORM_AUDIT_ACTIONS);

// ───────────────────────────── platform auth ─────────────────────────────

/** Platform admin passwords: 12..72 (bcrypt uses 72 bytes). Not trimmed. */
export const platformPasswordSchema = z.string().min(12).max(72);

/**
 * POST /platform/auth/login (no auth; rate-limited PLATFORM_LOGIN_RATE_LIMIT/min/IP, default 5).
 * 200 PlatformTokenResponse + Set-Cookie `diyaf_prt` (HttpOnly, Secure in prod, SameSite=Strict,
 * Path=/api/v1/platform/auth, Max-Age = the session's remaining absolute lifetime).
 * 401 INVALID_CREDENTIALS for an unknown email, a wrong password, an inactive admin AND a locked
 * account (same message; no account oracle). 5 consecutive failures lock the account for 15 min
 * (`failed_login_count`, `locked_until`); a success resets the counter. 429 RATE_LIMITED.
 */
export const platformLoginBodySchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});
export type PlatformLoginBody = z.infer<typeof platformLoginBodySchema>;

/** GET /platform/auth/me and `admin` in the token response. */
export const platformAdminMeSchema = z.object({
  id: uuidSchema,
  email: z.string(),
  name: z.string(),
  /** The server's DEPLOY_ENV, so the console can show a "demo environment" ribbon. */
  deployEnv: deployEnvSchema,
});
export type PlatformAdminMe = z.infer<typeof platformAdminMeSchema>;

/**
 * Access JWT: HS256 with PLATFORM_JWT_SECRET, claims { sub: admin id, aud: 'diyaf:platform',
 * iat, exp }, TTL PLATFORM_ACCESS_TOKEN_TTL (default 10m). Memory only on the client.
 */
export const platformTokenResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  admin: platformAdminMeSchema,
});
export type PlatformTokenResponse = z.infer<typeof platformTokenResponseSchema>;

/**
 * POST /platform/auth/refresh (cookie `diyaf_prt`) → 200 PlatformTokenResponse + rotated cookie.
 * Rotation with family reuse detection (as §4). Idle timeout 2 h (each rotation extends
 * `expires_at` to min(now + 2h, session_expires_at)); absolute session 12 h from login
 * (`session_expires_at`, copied through rotations). Expired/reused/inactive → 401 + cookie cleared.
 * POST /platform/auth/logout → 204, revokes the family, clears the cookie.
 */
export const PLATFORM_REFRESH_COOKIE = 'diyaf_prt';

/**
 * POST /platform/auth/change-password (platform JWT) → 204. Wrong current → 401
 * INVALID_CREDENTIALS. Revokes every other refresh family of the admin.
 */
export const platformChangePasswordBodySchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: platformPasswordSchema })
  .refine((b) => b.currentPassword !== b.newPassword, {
    message: 'same_password',
    path: ['newPassword'],
  });
export type PlatformChangePasswordBody = z.infer<typeof platformChangePasswordBodySchema>;

// ───────────────────────────── tenants ─────────────────────────────

/** Slugs the console may never use. `demo` is the demo tenant's (demo:reset relies on it, #117). */
export const RESERVED_TENANT_SLUGS = [
  'demo',
  'platform',
  'admin',
  'api',
  'app',
  'www',
  'console',
  'diyaf',
] as const;

/** Lower-case kebab, 3..40 chars, not reserved. Immutable after creation. */
export const tenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'invalid_slug')
  .refine((s) => !(RESERVED_TENANT_SLUGS as readonly string[]).includes(s), 'reserved_slug');

/** A valid IANA time zone (Intl). KSA tenants use Asia/Riyadh. Create-only. */
export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'invalid_timezone');

/** First branch of a new tenant: the POST /branches body without `id` (code is always B01). */
export const firstBranchBodySchema = createBranchBodySchema.omit({ id: true });
export type FirstBranchBody = z.infer<typeof firstBranchBodySchema>;

/**
 * POST /platform/tenants (#156). ONE transaction: tenant (status active, NEW_TENANT_DEFAULTS),
 * nextChangeSeq, branch B01, the standard chart of accounts (seedChartOfAccounts), one kitchen
 * station, the owner user (role owner, branch_id null, no PIN, must_change_password true,
 * temp_password_expires_at = now + TEMP_PASSWORD_TTL_HOURS), and the audit row. No opening
 * balances, menu, floor or devices. Errors: 409 CONFLICT { reason: 'duplicate', field: 'slug' |
 * 'owner.email' } (owner email is globally unique across tenants, #14); 409 { reason: 'id_exists' }.
 * The logo is uploaded afterwards (POST /platform/tenants/:id/logo).
 */
export const createTenantBodySchema = z.object({
  /** Optional client id (UUIDv7) for idempotent retries; else newId(). */
  id: uuidSchema.optional(),
  slug: tenantSlugSchema,
  nameAr: nameSchema,
  nameEn: nameSchema,
  /** Required: the receipt QR (tag 2) needs it. */
  vatNumber: vatNumberSchema,
  crNumber: nullableFormat(crNumberSchema).optional(),
  timezone: timeZoneSchema.optional(),
  receiptFooterAr: nullableText(300).optional(),
  receiptFooterEn: nullableText(300).optional(),
  discountApprovalBp: basisPointsSchema.optional(),
  branch: firstBranchBodySchema,
  owner: z.object({ nameAr: nameSchema, nameEn: nameSchema, email: emailSchema }),
});
export type CreateTenantBody = z.infer<typeof createTenantBodySchema>;

export const platformOwnerDtoSchema = z.object({
  id: uuidSchema,
  nameAr: z.string(),
  nameEn: z.string(),
  email: z.string().nullable(),
  isActive: z.boolean(),
  /** True until the owner replaces the console-issued temporary password (#165). */
  mustChangePassword: z.boolean(),
  tempPasswordExpiresAt: isoDateTimeSchema.nullable(),
  lastLoginAt: isoDateTimeSchema.nullable(),
});
export type PlatformOwnerDto = z.infer<typeof platformOwnerDtoSchema>;

export const platformBranchSummarySchema = z.object({
  id: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  isActive: z.boolean(),
});
export type PlatformBranchSummary = z.infer<typeof platformBranchSummarySchema>;

/** GET /platform/tenants/:id and the response of every tenant write. Owners = live role 'owner' users. */
export const platformTenantDetailSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  vatNumber: z.string().nullable(),
  crNumber: z.string().nullable(),
  logoUrl: z.string().nullable(),
  timezone: z.string(),
  currency: z.string(),
  receiptFooterAr: z.string().nullable(),
  receiptFooterEn: z.string().nullable(),
  discountApprovalBp: z.number().int(),
  status: tenantStatusSchema,
  suspendedAt: isoDateTimeSchema.nullable(),
  /** Internal note, never shown to the tenant. */
  suspendedReason: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  version: z.number().int(),
  owners: z.array(platformOwnerDtoSchema),
  branches: z.array(platformBranchSummarySchema),
});
export type PlatformTenantDetail = z.infer<typeof platformTenantDetailSchema>;

/**
 * 201 of POST /platform/tenants. `temporaryPassword` is shown ONCE (never stored in clear, never
 * logged, never audited); the console tells the operator to hand it to the owner, who must change
 * it at first sign-in (#165).
 */
export const createTenantResponseSchema = z.object({
  tenant: platformTenantDetailSchema,
  ownerId: uuidSchema,
  temporaryPassword: z.string(),
  temporaryPasswordExpiresAt: isoDateTimeSchema,
});
export type CreateTenantResponse = z.infer<typeof createTenantResponseSchema>;

/**
 * GET /platform/tenants?q=&status=&limit=&cursor=. `q` (trimmed, 1..100) matches slug, nameAr,
 * nameEn, vatNumber, crNumber and owner emails (case-insensitive substring). Live tenants only,
 * id DESC (newest first), cursor 'v1:<last id>'; a bad cursor → 400.
 */
export const platformTenantsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  status: tenantStatusSchema.optional(),
});
export type PlatformTenantsQuery = z.infer<typeof platformTenantsQuerySchema>;

export const platformTenantListItemSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  vatNumber: z.string().nullable(),
  crNumber: z.string().nullable(),
  status: tenantStatusSchema,
  suspendedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  /** Email of the oldest live owner, or null. */
  ownerEmail: z.string().nullable(),
  /** Live branches (active + inactive). */
  branchCount: z.number().int().nonnegative(),
});
export type PlatformTenantListItem = z.infer<typeof platformTenantListItemSchema>;
export const platformTenantsPageSchema = pageSchema(platformTenantListItemSchema);
export type PlatformTenantsPage = z.infer<typeof platformTenantsPageSchema>;

/**
 * PATCH /platform/tenants/:id. Omit = keep; `null`/'' clears a nullable field. vatNumber cannot be
 * cleared. slug and timezone are immutable (business dates depend on the timezone). Bumps the
 * tenant's change_seq (nextChangeSeq) so devices re-pull names/VAT/CR for receipts.
 * 409 VERSION_CONFLICT { currentVersion }.
 */
export const updatePlatformTenantBodySchema = z.object({
  version: versionSchema,
  nameAr: nameSchema.optional(),
  nameEn: nameSchema.optional(),
  vatNumber: vatNumberSchema.optional(),
  crNumber: nullableFormat(crNumberSchema).optional(),
  logoUrl: nullableFormat(uploadUrlSchema).optional(),
  receiptFooterAr: nullableText(300).optional(),
  receiptFooterEn: nullableText(300).optional(),
  discountApprovalBp: basisPointsSchema.optional(),
});
export type UpdatePlatformTenantBody = z.infer<typeof updatePlatformTenantBodySchema>;

/**
 * POST /platform/tenants/:id/logo: multipart image, same limits and errors as POST /uploads
 * (≤ UPLOAD_MAX_BYTES, jpeg/png/webp; UploadErrorDetails). Stored under the TENANT's upload dir
 * (`/uploads/<tenantId>/…`), sets tenants.logo_url (version + 1, change_seq). → 200 PlatformTenantDetail.
 */

/**
 * POST /platform/tenants/:id/suspend (#158). One transaction: status 'suspended', suspended_at
 * now(), suspended_reason, version + 1 (no change_seq: devices are blocked, not re-pulled),
 * revoke every live refresh token of the tenant, audit. Device tokens are NOT revoked. The access
 * status cache entry is dropped after commit. Already suspended → 200 unchanged (audited).
 * → 200 PlatformTenantDetail.
 */
export const suspendTenantBodySchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type SuspendTenantBody = z.infer<typeof suspendTenantBodySchema>;

/**
 * POST /platform/tenants/:id/reactivate (body `{}`): status 'active', suspended_at/reason null,
 * version + 1, audit, cache dropped. Already active → 200 unchanged. → 200 PlatformTenantDetail.
 */
export const reactivateTenantBodySchema = z.object({}).strict();

/**
 * POST /platform/tenants/:tenantId/owners/:userId/reset-password (body `{}`). userId must be a live
 * role 'owner' user of that tenant with an email, else 404. Sets a new temporary password
 * (must_change_password true, expires TEMP_PASSWORD_TTL_HOURS), clears the user's refresh tokens,
 * re-activates nothing (an inactive owner stays inactive). Allowed while the tenant is suspended.
 */
export const ownerPasswordResetParamsSchema = z.object({ id: uuidSchema, userId: uuidSchema });
export const ownerPasswordResetResponseSchema = z.object({
  userId: uuidSchema,
  email: z.string(),
  temporaryPassword: z.string(),
  temporaryPasswordExpiresAt: isoDateTimeSchema,
});
export type OwnerPasswordResetResponse = z.infer<typeof ownerPasswordResetResponseSchema>;

/**
 * GET /platform/tenants/:id/usage. All counts are live rows of that tenant.
 * - invoices30d / creditNotes30d: invoices by type with business_date ≥ (today in the tenant's
 *   timezone − 29 days) (uses the (tenant_id, business_date) index).
 * - lastDeviceSeenAt = max(devices.last_seen_at) (throttled to 1/min, any device request);
 *   lastPushAt = max(sync_ops.received_at). Both null when never.
 * No money totals (the platform does not need a tenant's revenue).
 */
export const tenantUsageSchema = z.object({
  tenantId: uuidSchema,
  asOf: isoDateTimeSchema,
  branches: z.object({ active: z.number().int(), inactive: z.number().int() }),
  devices: z.object({
    /** Not revoked; split by type. */
    pos: z.number().int(),
    kds: z.number().int(),
    revoked: z.number().int(),
  }),
  users: z.object({ active: z.number().int(), byRole: z.record(z.enum(ROLES), z.number().int()) }),
  invoices30d: z.number().int(),
  creditNotes30d: z.number().int(),
  lastDeviceSeenAt: isoDateTimeSchema.nullable(),
  lastPushAt: isoDateTimeSchema.nullable(),
  lastOwnerLoginAt: isoDateTimeSchema.nullable(),
});
export type TenantUsage = z.infer<typeof tenantUsageSchema>;

// ───────────────────────────── audit log ─────────────────────────────

/**
 * GET /platform/audit?tenantId=&action=&actorId=&from=&to=&limit=&cursor= (from/to = UTC dates of
 * `at`, inclusive). id DESC (UUIDv7 = newest first), cursor 'v1:<last id>'.
 */
export const platformAuditQuerySchema = paginationQuerySchema.extend({
  tenantId: uuidSchema.optional(),
  action: platformAuditActionSchema.optional(),
  actorId: uuidSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
});
export type PlatformAuditQuery = z.infer<typeof platformAuditQuerySchema>;

/**
 * One audit row. `before`/`after` are DTO snapshots of the changed fields (tenant detail fields,
 * owner { id, email, mustChangePassword }), or the query for reads. NEVER a password, hash, token
 * or temporary password.
 */
export const platformAuditEntrySchema = z.object({
  id: uuidSchema,
  at: isoDateTimeSchema,
  actorId: uuidSchema.nullable(),
  /** Admin email snapshot; 'cli' for CLI actions; the attempted email for a failed login. */
  actorEmail: z.string(),
  action: platformAuditActionSchema,
  tenantId: uuidSchema.nullable(),
  /** Denormalised tenant name for the list (null when no tenant). */
  tenantNameEn: z.string().nullable(),
  /** M16 adds 'ai_provider' | 'ai_model' | 'ai_settings' (PLATFORM_AUDIT_TARGET_TYPES). */
  targetType: z.enum(PLATFORM_AUDIT_TARGET_TYPES).nullable(),
  targetId: uuidSchema.nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  requestId: z.string().nullable(),
  ip: z.string().nullable(),
});
export type PlatformAuditEntry = z.infer<typeof platformAuditEntrySchema>;
export const platformAuditPageSchema = pageSchema(platformAuditEntrySchema);
export type PlatformAuditPage = z.infer<typeof platformAuditPageSchema>;

/** Generated server-side: 12 chars from an unambiguous alphabet, shown as `xxxx-xxxx-xxxx`. */
export const TEMP_PASSWORD_PATTERN = /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/;
