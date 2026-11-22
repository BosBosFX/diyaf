import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, inCheck, ts, updatedAt, version } from './_common';
import { PLATFORM_AUDIT_ACTIONS, PLATFORM_AUDIT_TARGET_TYPES } from './_enums';
import { tenants } from './tenancy';

/*
 * M14 platform realm (ARCHITECTURE §20.1, decisions #155, #157). NOT tenant-scoped: these tables
 * have no tenant_id (platform_audit_log has a nullable tenant reference), are never pulled, never
 * touched by tenant routes, and are reachable only through /api/v1/platform/* and the bootstrap CLI.
 */

/** Platform super-admins. Created only by the bootstrap CLI from env (never by an endpoint). */
export const platformAdmins = pgTable(
  'platform_admins',
  {
    id: id(),
    /** Stored lower-case. Its own namespace: unrelated to users.email. */
    email: text().notNull(),
    name: text().notNull(),
    passwordHash: text().notNull(),
    isActive: boolean().notNull().default(true),
    /** Consecutive failed logins; reset on success. 5 → locked_until = now + 15 min. */
    failedLoginCount: integer().notNull().default(0),
    lockedUntil: ts(),
    lastLoginAt: ts(),
    passwordChangedAt: ts().notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
  },
  (t) => [
    uniqueIndex('platform_admins_email_uq').on(t.email),
    check('platform_admins_failed_login_check', sql`${t.failedLoginCount} >= 0`),
  ],
);

/** Rotating refresh tokens of platform sessions (cookie `diyaf_prt`), like refresh_tokens (§4). */
export const platformRefreshTokens = pgTable(
  'platform_refresh_tokens',
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .references(() => platformAdmins.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique(),
    familyId: uuid().notNull(),
    /** Idle expiry: min(issued + 2 h, session_expires_at). */
    expiresAt: ts().notNull(),
    /** Absolute end of the session (login + 12 h), copied through rotations. */
    sessionExpiresAt: ts().notNull(),
    revokedAt: ts(),
    replacedBy: uuid(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('platform_refresh_tokens_admin_idx').on(t.adminId),
    index('platform_refresh_tokens_family_idx').on(t.familyId),
  ],
);

/**
 * Append-only audit of every platform action (#157). The API never updates or deletes rows.
 * Writes are inserted inside the action's transaction; reads after a 2xx response.
 * before/after never contain a password, hash, token or temporary password.
 */
export const platformAuditLog = pgTable(
  'platform_audit_log',
  {
    /** UUIDv7 (newId()), so id order = time order. */
    id: id(),
    at: ts().notNull().defaultNow(),
    /** null for CLI actions and failed logins with an unknown email. */
    actorAdminId: uuid().references(() => platformAdmins.id),
    /** Admin email snapshot, 'cli', or the attempted email of a failed login (trimmed, ≤ 254). */
    actorEmail: text().notNull(),
    action: text().notNull(),
    tenantId: uuid().references(() => tenants.id),
    targetType: text(),
    targetId: uuid(),
    before: jsonb(),
    after: jsonb(),
    requestId: text(),
    ip: text(),
    userAgent: text(),
  },
  (t) => [
    inCheck('platform_audit_log_action_check', t.action, PLATFORM_AUDIT_ACTIONS),
    check(
      'platform_audit_log_target_type_check',
      sql`${t.targetType} IS NULL OR ${t.targetType} IN (${sql.raw(
        PLATFORM_AUDIT_TARGET_TYPES.map((v) => `'${v}'`).join(', '),
      )})`,
    ),
    index('platform_audit_log_at_idx').on(t.at),
    index('platform_audit_log_tenant_idx').on(t.tenantId, t.at),
    index('platform_audit_log_actor_idx').on(t.actorAdminId, t.at),
  ],
);
