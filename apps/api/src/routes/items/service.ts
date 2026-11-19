import {
  newId,
  type CreateItemBody,
  type ItemAdminDto,
  type ItemDto,
  type ItemModifierGroupDto,
  type SetItemModifierGroupsBody,
  type UpdateItemBody,
} from '@diyaf/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db, DbOrTx } from '../../db/client';
import {
  categories,
  itemModifierGroups,
  items,
  kitchenStations,
  modifierGroups,
} from '../../db/schema';
import { assertOwned } from '../../lib/scope';
import {
  assertOwnUpload,
  defined,
  findLive,
  patchVersioned,
  softDelete,
  softDeleteOne,
} from '../../lib/crud';
import { AppError } from '../../plugins/errors';

type Row = typeof items.$inferSelect;
export const toItemDto = (r: Row): ItemDto => ({
  id: r.id,
  categoryId: r.categoryId,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  descriptionAr: r.descriptionAr,
  descriptionEn: r.descriptionEn,
  price: r.price,
  vatRateBp: r.vatRateBp,
  imageUrl: r.imageUrl,
  stationId: r.stationId,
  sku: r.sku,
  sortOrder: r.sortOrder,
  isActive: r.isActive,
  version: r.version,
});

export const toLinkDto = (r: typeof itemModifierGroups.$inferSelect): ItemModifierGroupDto => ({
  id: r.id,
  itemId: r.itemId,
  groupId: r.groupId,
  sortOrder: r.sortOrder,
  version: r.version,
});

async function withLinks(tx: DbOrTx, tenantId: string, rows: Row[]): Promise<ItemAdminDto[]> {
  if (rows.length === 0) return [];
  const links = await tx
    .select()
    .from(itemModifierGroups)
    .where(
      and(
        eq(itemModifierGroups.tenantId, tenantId),
        isNull(itemModifierGroups.deletedAt),
        inArray(
          itemModifierGroups.itemId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(asc(itemModifierGroups.sortOrder), asc(itemModifierGroups.groupId));
  return rows.map((r) => ({
    ...toItemDto(r),
    modifierGroups: links
      .filter((l) => l.itemId === r.id)
      .map((l) => ({ groupId: l.groupId, sortOrder: l.sortOrder })),
  }));
}

export async function listItems(db: Db, tenantId: string, categoryId?: string) {
  const rows = await db
    .select()
    .from(items)
    .where(
      and(
        eq(items.tenantId, tenantId),
        isNull(items.deletedAt),
        categoryId ? eq(items.categoryId, categoryId) : undefined,
      ),
    )
    .orderBy(asc(items.sortOrder), asc(items.id));
  return withLinks(db, tenantId, rows);
}

export async function getItem(db: DbOrTx, tenantId: string, id: string) {
  const row = await findLive(db, items, tenantId, id);
  if (!row) throw new AppError('NOT_FOUND', 'Item not found');
  const [dto] = await withLinks(db, tenantId, [row]);
  return dto as ItemAdminDto;
}

export async function createItem(db: Db, tenantId: string, body: CreateItemBody) {
  assertOwnUpload(body.imageUrl, tenantId, 'imageUrl');
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    await assertOwned(tx, categories, [body.categoryId], tenantId);
    if (body.stationId) await assertOwned(tx, kitchenStations, [body.stationId], tenantId);
    const { id, ...fields } = body;
    const [row] = await tx
      .insert(items)
      .values({ ...fields, id: id ?? newId(), tenantId, changeSeq })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    const [dto] = await withLinks(tx, tenantId, [row]);
    return dto as ItemAdminDto;
  });
}

export async function updateItem(db: Db, tenantId: string, id: string, body: UpdateItemBody) {
  assertOwnUpload(body.imageUrl, tenantId, 'imageUrl');
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    if (body.categoryId) await assertOwned(tx, categories, [body.categoryId], tenantId);
    if (body.stationId) await assertOwned(tx, kitchenStations, [body.stationId], tenantId);
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, items, {
      tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      label: 'Item',
    });
    const [dto] = await withLinks(tx, tenantId, [row]);
    return dto as ItemAdminDto;
  });
}

export async function deleteItem(db: Db, tenantId: string, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    await softDeleteOne(tx, items, { tenantId, changeSeq, id, label: 'Item' });
    await softDelete(tx, itemModifierGroups, {
      tenantId,
      changeSeq,
      where: eq(itemModifierGroups.itemId, id),
    });
  });
}

/** Replaces the item's link set (§3.3.3). Last write wins; the item's own version is untouched. */
export async function setItemModifierGroups(
  db: Db,
  tenantId: string,
  id: string,
  body: SetItemModifierGroupsBody,
) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    if (!(await findLive(tx, items, tenantId, id)))
      throw new AppError('NOT_FOUND', 'Item not found');
    await assertOwned(
      tx,
      modifierGroups,
      body.groups.map((g) => g.groupId),
      tenantId,
    );
    const existing = await tx
      .select()
      .from(itemModifierGroups)
      .where(
        and(
          eq(itemModifierGroups.tenantId, tenantId),
          eq(itemModifierGroups.itemId, id),
          isNull(itemModifierGroups.deletedAt),
        ),
      );
    const wanted = new Map(body.groups.map((g) => [g.groupId, g.sortOrder]));
    const have = new Map(existing.map((l) => [l.groupId, l]));

    const removed = existing.filter((l) => !wanted.has(l.groupId)).map((l) => l.id);
    if (removed.length > 0)
      await softDelete(tx, itemModifierGroups, {
        tenantId,
        changeSeq,
        where: inArray(itemModifierGroups.id, removed),
      });
    for (const l of existing) {
      const sortOrder = wanted.get(l.groupId);
      if (sortOrder !== undefined && sortOrder !== l.sortOrder)
        await patchVersioned(tx, itemModifierGroups, {
          tenantId,
          id: l.id,
          version: l.version,
          changeSeq,
          set: { sortOrder },
          label: 'Link',
        });
    }
    const fresh = body.groups.filter((g) => !have.has(g.groupId));
    if (fresh.length > 0)
      await tx.insert(itemModifierGroups).values(
        fresh.map((g) => ({
          id: newId(),
          tenantId,
          changeSeq,
          itemId: id,
          groupId: g.groupId,
          sortOrder: g.sortOrder,
        })),
      );
    return getItem(tx, tenantId, id);
  });
}
