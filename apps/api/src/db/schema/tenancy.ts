import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  branchId,
  changeSeq,
  changeSeqIndex,
  createdAt,
  deletedAt,
  id,
  inCheck,
  std,
  tenantId,
  ts,
  updatedAt,
  version,
} from './_common';
import { DEVICE_TYPES, ROLES, TENANT_STATUSES } from './_enums';
import { kitchenStations } from './catalog';

export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    slug: text().notNull().unique(),
    status: text().notNull().default('active'),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    vatNumber: text(),
    crNumber: text(),
    logoUrl: text(),
    receiptFooterAr: text(),
    receiptFooterEn: text(),
    timezone: text().notNull().default('Asia/Riyadh'),
    currency: text().notNull().default('SAR'),
    discountApprovalBp: integer().notNull().default(1000),
    /** M14 (#158): set iff status = 'suspended' (CHECK). */
    suspendedAt: ts(),
    /** M14: internal platform note, never shown to the tenant. */
    suspendedReason: text(),
    syncSeq: bigint({ mode: 'number' }).notNull().default(0),
    changeSeq: bigint({ mode: 'number' }).notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
    deletedAt: deletedAt(),
  },
  (t) => [
    inCheck('tenants_status_check', t.status, TENANT_STATUSES),
    check(
      'tenants_vat_number_check',
      sql`${t.vatNumber} IS NULL OR ${t.vatNumber} ~ '^3[0-9]{13}3$'`,
    ),
    check(
      'tenants_suspended_check',
      sql`(${t.status} = 'suspended') = (${t.suspendedAt} IS NOT NULL)`,
    ),
  ],
);

export const branches = pgTable(
  'branches',
  {
    ...std(),
    changeSeq: changeSeq(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    street: text(),
    buildingNo: text(),
    district: text(),
    city: text(),
    postalCode: text(),
    additionalNo: text(),
    phone: text(),
    // No CR column (#153): one CR per business covers all branches; CR and VAT number live on the tenant.
    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex('branches_tenant_code_uq').on(t.tenantId, t.code),
    changeSeqIndex('branches', t),
  ],
);

export const users = pgTable(
  'users',
  {
    ...std(),
    changeSeq: changeSeq(),
    branchId: uuid().references((): AnyPgColumn => branches.id),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    email: text(),
    passwordHash: text(),
    pinHash: text(),
    role: text().notNull(),
    isActive: boolean().notNull().default(true),
    lastLoginAt: ts(),
    /** M14 (#165): signing in with a console-issued temporary password; cleared by change-password. */
    mustChangePassword: boolean().notNull().default(false),
    /** M14: expiry of that temporary password; set iff must_change_password (CHECK). */
    tempPasswordExpiresAt: ts(),
    /** M14 (#170): access JWTs with iat before this are refused; set by every password write; never pulled. */
    passwordChangedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    inCheck('users_role_check', t.role, ROLES),
    check(
      'users_temp_password_check',
      sql`${t.mustChangePassword} = (${t.tempPasswordExpiresAt} IS NOT NULL)`,
    ),
    uniqueIndex('users_email_uq')
      .on(t.email)
      .where(sql`${t.email} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index('users_tenant_branch_idx').on(t.tenantId, t.branchId),
    changeSeqIndex('users', t),
  ],
);

export const devices = pgTable(
  'devices',
  {
    ...std(),
    changeSeq: changeSeq(),
    branchId: branchId(),
    code: text().notNull(),
    name: text().notNull(),
    type: text().notNull(),
    stationId: uuid().references((): AnyPgColumn => kitchenStations.id),
    tokenHash: text().notNull(),
    tokenIssuedAt: ts().notNull(),
    lastSeenAt: ts(),
    revokedAt: ts(),
    /** Unsynced ops (outbox + outboxFailed) last reported by the device (decision #62). Bookkeeping: no change_seq bump. */
    pendingOps: integer(),
    /** Server time of that report. */
    pendingReportedAt: ts(),
  },
  (t) => [
    inCheck('devices_type_check', t.type, DEVICE_TYPES),
    check('devices_pending_ops_check', sql`${t.pendingOps} IS NULL OR ${t.pendingOps} >= 0`),
    uniqueIndex('devices_tenant_code_uq').on(t.tenantId, t.code),
    uniqueIndex('devices_token_hash_uq').on(t.tokenHash),
    changeSeqIndex('devices', t),
  ],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique(),
    familyId: uuid().notNull(),
    expiresAt: ts().notNull(),
    revokedAt: ts(),
    replacedBy: uuid(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('refresh_tokens_user_idx').on(t.userId),
    index('refresh_tokens_family_idx').on(t.familyId),
  ],
);
