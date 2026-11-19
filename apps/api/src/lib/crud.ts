import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { DbOrTx } from '../db/client';
import { AppError } from '../plugins/errors';

/** A REF table with the STD + change_seq columns. */
export type RefTable = PgTable & {
  id: PgColumn;
  tenantId: PgColumn;
  version: PgColumn;
  deletedAt: PgColumn;
  changeSeq: PgColumn;
};

/** Drops undefined keys so `set()` only carries what the PATCH body actually sent. */
export function defined<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Live row by id inside the tenant (plus an optional extra scope). */
export async function findLive<T extends RefTable>(
  tx: DbOrTx,
  table: T,
  tenantId: string,
  id: string,
  scope?: SQL,
): Promise<T['$inferSelect'] | undefined> {
  const rows = await tx
    .select()
    .from(table as PgTable)
    .where(and(eq(table.id, id), eq(table.tenantId, tenantId), isNull(table.deletedAt), scope))
    .limit(1);
  return rows[0] as T['$inferSelect'] | undefined;
}

/**
 * PATCH with optimistic locking (§3.3.1 rule 5). `set` must NOT contain version/changeSeq.
 * Zero rows: missing -> 404, otherwise 409 VERSION_CONFLICT { currentVersion }.
 */
export async function patchVersioned<T extends RefTable>(
  tx: DbOrTx,
  table: T,
  o: {
    tenantId: string;
    id: string;
    version: number;
    changeSeq: number;
    set: Record<string, unknown>;
    scope?: SQL;
    label: string;
  },
): Promise<T['$inferSelect']> {
  const rows = (await tx
    .update(table as PgTable)
    .set({ ...o.set, version: sql`${table.version} + 1`, changeSeq: o.changeSeq } as never)
    .where(
      and(
        eq(table.id, o.id),
        eq(table.tenantId, o.tenantId),
        isNull(table.deletedAt),
        eq(table.version, o.version),
        o.scope,
      ),
    )
    .returning()) as T['$inferSelect'][];
  if (rows[0]) return rows[0];
  const current = await findLive(tx, table, o.tenantId, o.id, o.scope);
  if (!current) throw new AppError('NOT_FOUND', `${o.label} not found`);
  throw new AppError('VERSION_CONFLICT', 'Version conflict', {
    currentVersion: (current as { version: number }).version,
  });
}

/** Soft delete (§3.3.1 rule 6). Returns false when there was no live row. */
export async function softDelete(
  tx: DbOrTx,
  table: RefTable,
  o: { tenantId: string; changeSeq: number; where: SQL },
): Promise<number> {
  const rows = await tx
    .update(table as PgTable)
    .set({
      deletedAt: new Date(),
      version: sql`${table.version} + 1`,
      changeSeq: o.changeSeq,
    } as never)
    .where(and(eq(table.tenantId, o.tenantId), isNull(table.deletedAt), o.where))
    .returning({ id: table.id });
  return rows.length;
}

export async function softDeleteOne(
  tx: DbOrTx,
  table: RefTable,
  o: { tenantId: string; changeSeq: number; id: string; scope?: SQL; label: string },
): Promise<void> {
  const n = await softDelete(tx, table, {
    tenantId: o.tenantId,
    changeSeq: o.changeSeq,
    where: and(eq(table.id, o.id), o.scope) as SQL,
  });
  if (n === 0) throw new AppError('NOT_FOUND', `${o.label} not found`);
}

export async function countLive(
  tx: DbOrTx,
  table: RefTable,
  tenantId: string,
  where: SQL | undefined,
): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(table as PgTable)
    .where(and(eq(table.tenantId, tenantId), isNull(table.deletedAt), where));
  return row?.n ?? 0;
}

export function hasDependants(dependants: Record<string, number>): never | void {
  const nonzero = Object.fromEntries(Object.entries(dependants).filter(([, n]) => n > 0));
  if (Object.keys(nonzero).length > 0)
    throw new AppError('CONFLICT', 'Record has dependants', {
      reason: 'has_dependants',
      dependants,
    });
}

/** 400 foreign_upload when an image url points at another tenant's folder (§3.3.1 rule 9). */
export function assertOwnUpload(url: string | null | undefined, tenantId: string, field: string) {
  if (!url) return;
  const tenantSegment = url.split('/')[2];
  if (tenantSegment !== tenantId)
    throw new AppError('VALIDATION_FAILED', 'Request validation failed', [
      { path: [field], message: 'foreign_upload' },
    ]);
}
