import { newId, type PlatformAuditAction, type PlatformAuditTargetType } from '@diyaf/shared';
import type { FastifyRequest } from 'fastify';
import type { DbOrTx } from '../db/client';
import { platformAuditLog } from '../db/schema';

export interface AuditInput {
  action: PlatformAuditAction;
  tenantId?: string | null;
  targetType?: PlatformAuditTargetType | null;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  /** Overrides the request's admin (login: the admin is not on the request yet). */
  actor?: { adminId: string | null; email: string };
}

/**
 * Appends one platform_audit_log row (#157). The API has no update/delete path for the table.
 * before/after must be DTO fields only: never a password, hash, token or temporary password.
 */
export async function writeAudit(
  db: DbOrTx,
  request: FastifyRequest | null,
  input: AuditInput,
): Promise<void> {
  const actor = input.actor ?? {
    adminId: request?.platform?.adminId ?? null,
    email: request?.platform?.email ?? 'cli',
  };
  await db.insert(platformAuditLog).values({
    id: newId(),
    actorAdminId: actor.adminId,
    actorEmail: actor.email.slice(0, 254),
    action: input.action,
    tenantId: input.tenantId ?? null,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    before: input.before ?? null,
    after: input.after ?? null,
    requestId: request?.id ?? null,
    ip: request?.ip ?? null,
    userAgent: request?.headers['user-agent']?.slice(0, 255) ?? null,
  });
}
