import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { DbOrTx } from '../db/client';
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
