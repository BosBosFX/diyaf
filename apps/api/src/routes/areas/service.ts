import { newId, type AreaDto, type CreateAreaBody, type UpdateAreaBody } from '@diyaf/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db } from '../../db/client';
import { areas, tables } from '../../db/schema';
import {
  countLive,
  defined,
  findLive,
  hasDependants,
  patchVersioned,
  softDeleteOne,
} from '../../lib/crud';
import { assertBranchActive, resolveBranchId } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

export const toAreaDto = (r: typeof areas.$inferSelect): AreaDto => ({
  id: r.id,
  branchId: r.branchId,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  sortOrder: r.sortOrder,
  version: r.version,
});

/** A branch-bound actor only sees rows of their own branch (404 otherwise). */
export const branchScope = (auth: UserAuth) =>
  auth.branchId ? eq(areas.branchId, auth.branchId) : undefined;

export async function listAreas(db: Db, auth: UserAuth, branchId?: string) {
  const branch = await resolveBranchId(db, auth, branchId);
  const rows = await db
    .select()
    .from(areas)
    .where(
      and(eq(areas.tenantId, auth.tenantId), eq(areas.branchId, branch), isNull(areas.deletedAt)),
    )
    .orderBy(asc(areas.sortOrder), asc(areas.id));
  return rows.map(toAreaDto);
}

export async function getArea(db: Db, auth: UserAuth, id: string) {
  const row = await findLive(db, areas, auth.tenantId, id, branchScope(auth));
  if (!row) throw new AppError('NOT_FOUND', 'Area not found');
  return toAreaDto(row);
}

export async function createArea(db: Db, auth: UserAuth, body: CreateAreaBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const branchId = await resolveBranchId(tx, auth, body.branchId);
    await assertBranchActive(tx, auth.tenantId, branchId);
    const [row] = await tx
      .insert(areas)
      .values({
        id: body.id ?? newId(),
        tenantId: auth.tenantId,
        changeSeq,
        branchId,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        sortOrder: body.sortOrder,
      })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toAreaDto(row);
  });
}

export async function updateArea(db: Db, auth: UserAuth, id: string, body: UpdateAreaBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, areas, {
      tenantId: auth.tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      scope: branchScope(auth),
      label: 'Area',
    });
    return toAreaDto(row);
  });
}

export async function deleteArea(db: Db, auth: UserAuth, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    if (!(await findLive(tx, areas, auth.tenantId, id, branchScope(auth))))
      throw new AppError('NOT_FOUND', 'Area not found');
    hasDependants({
      tables: await countLive(tx, tables, auth.tenantId, eq(tables.areaId, id)),
    });
    await softDeleteOne(tx, areas, {
      tenantId: auth.tenantId,
      changeSeq,
      id,
      scope: branchScope(auth),
      label: 'Area',
    });
  });
}
