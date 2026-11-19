import {
  newId,
  type CategoryDto,
  type CreateCategoryBody,
  type UpdateCategoryBody,
} from '@diyaf/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db } from '../../db/client';
import { categories, items } from '../../db/schema';
import {
  assertOwnUpload,
  countLive,
  defined,
  findLive,
  hasDependants,
  patchVersioned,
  softDeleteOne,
} from '../../lib/crud';
import { AppError } from '../../plugins/errors';

type Row = typeof categories.$inferSelect;
export const toCategoryDto = (r: Row): CategoryDto => ({
  id: r.id,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  color: r.color,
  imageUrl: r.imageUrl,
  sortOrder: r.sortOrder,
  isActive: r.isActive,
  version: r.version,
});

export async function listCategories(db: Db, tenantId: string) {
  const rows = await db
    .select()
    .from(categories)
    .where(and(eq(categories.tenantId, tenantId), isNull(categories.deletedAt)))
    .orderBy(asc(categories.sortOrder), asc(categories.id));
  return rows.map(toCategoryDto);
}

export async function getCategory(db: Db, tenantId: string, id: string) {
  const row = await findLive(db, categories, tenantId, id);
  if (!row) throw new AppError('NOT_FOUND', 'Category not found');
  return toCategoryDto(row);
}

export async function createCategory(db: Db, tenantId: string, body: CreateCategoryBody) {
  assertOwnUpload(body.imageUrl, tenantId, 'imageUrl');
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const { id, ...fields } = body;
    const [row] = await tx
      .insert(categories)
      .values({ ...fields, id: id ?? newId(), tenantId, changeSeq })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toCategoryDto(row);
  });
}

export async function updateCategory(
  db: Db,
  tenantId: string,
  id: string,
  body: UpdateCategoryBody,
) {
  assertOwnUpload(body.imageUrl, tenantId, 'imageUrl');
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, categories, {
      tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      label: 'Category',
    });
    return toCategoryDto(row);
  });
}

export async function deleteCategory(db: Db, tenantId: string, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    if (!(await findLive(tx, categories, tenantId, id)))
      throw new AppError('NOT_FOUND', 'Category not found');
    hasDependants({ items: await countLive(tx, items, tenantId, eq(items.categoryId, id)) });
    await softDeleteOne(tx, categories, { tenantId, changeSeq, id, label: 'Category' });
  });
}
