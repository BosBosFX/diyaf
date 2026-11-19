import { newId, type CreateTableBody, type TableDto, type UpdateTableBody } from '@diyaf/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db } from '../../db/client';
import { areas, orders, tables } from '../../db/schema';
import { defined, findLive, hasDependants, patchVersioned, softDeleteOne } from '../../lib/crud';
import { resolveBranchId } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

export const toTableDto = (r: typeof tables.$inferSelect): TableDto => ({
  id: r.id,
  branchId: r.branchId,
  areaId: r.areaId,
  name: r.name,
  capacity: r.capacity,
  sortOrder: r.sortOrder,
  isActive: r.isActive,
  version: r.version,
});

const branchScope = (auth: UserAuth) =>
  auth.branchId ? eq(tables.branchId, auth.branchId) : undefined;

export async function listTables(db: Db, auth: UserAuth, branchId?: string, areaId?: string) {
  const branch = await resolveBranchId(db, auth, branchId);
  const rows = await db
    .select()
    .from(tables)
    .where(
      and(
        eq(tables.tenantId, auth.tenantId),
        eq(tables.branchId, branch),
        isNull(tables.deletedAt),
        areaId ? eq(tables.areaId, areaId) : undefined,
      ),
    )
    .orderBy(asc(tables.sortOrder), asc(tables.id));
  return rows.map(toTableDto);
}

export async function getTable(db: Db, auth: UserAuth, id: string) {
  const row = await findLive(db, tables, auth.tenantId, id, branchScope(auth));
  if (!row) throw new AppError('NOT_FOUND', 'Table not found');
  return toTableDto(row);
}

export async function createTable(db: Db, auth: UserAuth, body: CreateTableBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    // The area decides the branch; a branch-bound actor's area must be in their branch (else 404).
    const area = await findLive(
      tx,
      areas,
      auth.tenantId,
      body.areaId,
      auth.branchId ? eq(areas.branchId, auth.branchId) : undefined,
    );
    if (!area) throw new AppError('NOT_FOUND', 'Area not found');
    const [row] = await tx
      .insert(tables)
      .values({
        id: body.id ?? newId(),
        tenantId: auth.tenantId,
        changeSeq,
        branchId: area.branchId,
        areaId: area.id,
        name: body.name,
        capacity: body.capacity,
        sortOrder: body.sortOrder,
        isActive: body.isActive,
      })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toTableDto(row);
  });
}

export async function updateTable(db: Db, auth: UserAuth, id: string, body: UpdateTableBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const current = await findLive(tx, tables, auth.tenantId, id, branchScope(auth));
    if (!current) throw new AppError('NOT_FOUND', 'Table not found');
    if (body.areaId && body.areaId !== current.areaId) {
      const area = await findLive(tx, areas, auth.tenantId, body.areaId);
      if (!area) throw new AppError('NOT_FOUND', 'Area not found');
      if (area.branchId !== current.branchId)
        throw new AppError('VALIDATION_FAILED', 'Request validation failed', [
          { path: ['areaId'], message: 'area_other_branch' },
        ]);
    }
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, tables, {
      tenantId: auth.tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      scope: branchScope(auth),
      label: 'Table',
    });
    return toTableDto(row);
  });
}

export async function deleteTable(db: Db, auth: UserAuth, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    // Live open/held/billed orders still occupy the table (M2).
    const [occ] = await tx
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, auth.tenantId),
          eq(orders.tableId, id),
          isNull(orders.deletedAt),
          inArray(orders.status, ['open', 'held', 'billed']),
        ),
      );
    hasDependants({ orders: occ?.n ?? 0 });
    await softDeleteOne(tx, tables, {
      tenantId: auth.tenantId,
      changeSeq,
      id,
      scope: branchScope(auth),
      label: 'Table',
    });
  });
}
