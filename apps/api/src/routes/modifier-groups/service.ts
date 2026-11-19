import {
  modifierGroupSelectionIssue,
  newId,
  type CreateModifierBody,
  type CreateModifierGroupBody,
  type ModifierDto,
  type ModifierGroupAdminDto,
  type ModifierGroupDto,
  type UpdateModifierBody,
  type UpdateModifierGroupBody,
} from '@diyaf/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db, DbOrTx } from '../../db/client';
import { itemModifierGroups, items, modifierGroups, modifiers } from '../../db/schema';
import { defined, findLive, patchVersioned, softDelete, softDeleteOne } from '../../lib/crud';
import { assertOwned } from '../../lib/scope';
import { AppError } from '../../plugins/errors';

export const toModifierGroupDto = (r: typeof modifierGroups.$inferSelect): ModifierGroupDto => ({
  id: r.id,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  selection: r.selection as ModifierGroupDto['selection'],
  minSelect: r.minSelect,
  maxSelect: r.maxSelect,
  sortOrder: r.sortOrder,
  version: r.version,
});

export const toModifierDto = (r: typeof modifiers.$inferSelect): ModifierDto => ({
  id: r.id,
  groupId: r.groupId,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  priceDelta: r.priceDelta,
  isDefault: r.isDefault,
  isActive: r.isActive,
  sortOrder: r.sortOrder,
  version: r.version,
});

async function withChildren(
  tx: DbOrTx,
  tenantId: string,
  rows: (typeof modifierGroups.$inferSelect)[],
): Promise<ModifierGroupAdminDto[]> {
  if (rows.length === 0) return [];
  const gids = rows.map((r) => r.id);
  const mods = await tx
    .select()
    .from(modifiers)
    .where(
      and(
        eq(modifiers.tenantId, tenantId),
        isNull(modifiers.deletedAt),
        inArray(modifiers.groupId, gids),
      ),
    )
    .orderBy(asc(modifiers.sortOrder), asc(modifiers.id));
  const counts = await tx
    .select({
      groupId: itemModifierGroups.groupId,
      n: sql<number>`count(*)`.mapWith(Number),
    })
    .from(itemModifierGroups)
    .innerJoin(items, eq(items.id, itemModifierGroups.itemId))
    .where(
      and(
        eq(itemModifierGroups.tenantId, tenantId),
        isNull(itemModifierGroups.deletedAt),
        isNull(items.deletedAt),
        inArray(itemModifierGroups.groupId, gids),
      ),
    )
    .groupBy(itemModifierGroups.groupId);
  const countBy = new Map(counts.map((c) => [c.groupId, c.n]));
  return rows.map((r) => ({
    ...toModifierGroupDto(r),
    modifiers: mods.filter((m) => m.groupId === r.id).map(toModifierDto),
    itemCount: countBy.get(r.id) ?? 0,
  }));
}

export async function listGroups(db: Db, tenantId: string) {
  const rows = await db
    .select()
    .from(modifierGroups)
    .where(and(eq(modifierGroups.tenantId, tenantId), isNull(modifierGroups.deletedAt)))
    .orderBy(asc(modifierGroups.sortOrder), asc(modifierGroups.id));
  return withChildren(db, tenantId, rows);
}

export async function getGroup(db: DbOrTx, tenantId: string, id: string) {
  const row = await findLive(db, modifierGroups, tenantId, id);
  if (!row) throw new AppError('NOT_FOUND', 'Modifier group not found');
  const [dto] = await withChildren(db, tenantId, [row]);
  return dto as ModifierGroupAdminDto;
}

export async function createGroup(db: Db, tenantId: string, body: CreateModifierGroupBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const { id, ...fields } = body;
    const [row] = await tx
      .insert(modifierGroups)
      .values({ ...fields, id: id ?? newId(), tenantId, changeSeq })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return { ...toModifierGroupDto(row), modifiers: [], itemCount: 0 };
  });
}

export async function updateGroup(
  db: Db,
  tenantId: string,
  id: string,
  body: UpdateModifierGroupBody,
) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const current = await findLive(tx, modifierGroups, tenantId, id);
    if (!current) throw new AppError('NOT_FOUND', 'Modifier group not found');
    const { version, ...fields } = body;
    if (current.version === version) {
      const issue = modifierGroupSelectionIssue({
        selection: (fields.selection ?? current.selection) as 'single' | 'multi',
        minSelect: fields.minSelect ?? current.minSelect,
        maxSelect: fields.maxSelect ?? current.maxSelect,
      });
      if (issue)
        throw new AppError('VALIDATION_FAILED', 'Request validation failed', [
          { path: ['maxSelect'], message: issue },
        ]);
    }
    await patchVersioned(tx, modifierGroups, {
      tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      label: 'Modifier group',
    });
    return getGroup(tx, tenantId, id);
  });
}

export async function deleteGroup(db: Db, tenantId: string, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    await softDeleteOne(tx, modifierGroups, { tenantId, changeSeq, id, label: 'Modifier group' });
    await softDelete(tx, modifiers, { tenantId, changeSeq, where: eq(modifiers.groupId, id) });
    await softDelete(tx, itemModifierGroups, {
      tenantId,
      changeSeq,
      where: eq(itemModifierGroups.groupId, id),
    });
  });
}

// ───────────── modifiers ─────────────

export async function listModifiers(db: Db, tenantId: string, groupId: string) {
  if (!(await findLive(db, modifierGroups, tenantId, groupId)))
    throw new AppError('NOT_FOUND', 'Modifier group not found');
  const rows = await db
    .select()
    .from(modifiers)
    .where(
      and(
        eq(modifiers.tenantId, tenantId),
        eq(modifiers.groupId, groupId),
        isNull(modifiers.deletedAt),
      ),
    )
    .orderBy(asc(modifiers.sortOrder), asc(modifiers.id));
  return rows.map(toModifierDto);
}

export async function createModifier(
  db: Db,
  tenantId: string,
  groupId: string,
  body: CreateModifierBody,
) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    await assertOwned(tx, modifierGroups, [groupId], tenantId);
    const { id, ...fields } = body;
    const [row] = await tx
      .insert(modifiers)
      .values({ ...fields, id: id ?? newId(), tenantId, changeSeq, groupId })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toModifierDto(row);
  });
}

export async function updateModifier(
  db: Db,
  tenantId: string,
  id: string,
  body: UpdateModifierBody,
) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, modifiers, {
      tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      label: 'Modifier',
    });
    return toModifierDto(row);
  });
}

export async function deleteModifier(db: Db, tenantId: string, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    await softDeleteOne(tx, modifiers, { tenantId, changeSeq, id, label: 'Modifier' });
  });
}
