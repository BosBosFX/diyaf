import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { DbOrTx } from '../db/client';
import { branches } from '../db/schema';
import type { UserAuth } from '../plugins/auth';
import { AppError } from '../plugins/errors';

type Scoped = PgTable & { id: PgColumn; tenantId: PgColumn; deletedAt?: PgColumn };

/**
 * Verifies every id belongs to the tenant (and is not soft-deleted). Throws NOT_FOUND otherwise,
 * so a foreign id is indistinguishable from a missing one.
 */
export async function assertOwned(
  tx: DbOrTx,
  table: Scoped,
  ids: string[],
  tenantId: string,
): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const conds = [inArray(table.id, unique), eq(table.tenantId, tenantId)];
  if (table.deletedAt) conds.push(isNull(table.deletedAt));
  const [row] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(table)
    .where(and(...conds));
  if ((row?.n ?? 0) !== unique.length)
    throw new AppError('NOT_FOUND', 'Referenced record not found');
}

/**
 * Resolves the branch a branch-scoped back-office request acts on (ARCHITECTURE §3.3.2).
 * - branch-bound actor: `requested` must be absent or equal, else 403 branch_scope.
 * - tenant-wide actor: `requested` is verified with assertOwned; absent -> the tenant's default
 *   branch (oldest live, active branch).
 */
export async function resolveBranchId(
  tx: DbOrTx,
  auth: UserAuth,
  requested?: string | null,
): Promise<string> {
  if (auth.branchId) {
    if (requested && requested !== auth.branchId)
      throw new AppError('FORBIDDEN', 'Branch not permitted', { reason: 'branch_scope' });
    return auth.branchId;
  }
  if (requested) {
    await assertOwned(tx, branches, [requested], auth.tenantId);
    return requested;
  }
  const [b] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(
        eq(branches.tenantId, auth.tenantId),
        isNull(branches.deletedAt),
        eq(branches.isActive, true),
      ),
    )
    .orderBy(asc(branches.createdAt), asc(branches.id))
    .limit(1);
  if (!b) throw new AppError('NOT_FOUND', 'No branch configured');
  return b.id;
}

/**
 * Branch scope of reports, the dashboard and expense lists (ARCHITECTURE §13.3, decision #98).
 * Follows the token's branch, not the role:
 * - branch-bound actor: `requested` absent or equal -> its branch; another -> 403 branch_scope.
 * - tenant-wide actor: `requested` is verified (assertOwned -> 404); absent -> null = all branches.
 */
export async function resolveReportBranch(
  tx: DbOrTx,
  auth: UserAuth,
  requested?: string | null,
): Promise<string | null> {
  if (auth.branchId) {
    if (requested && requested !== auth.branchId)
      throw new AppError('FORBIDDEN', 'Branch not permitted', { reason: 'branch_scope' });
    return auth.branchId;
  }
  if (!requested) return null;
  await assertOwned(tx, branches, [requested], auth.tenantId);
  return requested;
}
