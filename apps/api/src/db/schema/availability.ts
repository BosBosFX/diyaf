import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { branchId, changeSeq, changeSeqIndex, std } from './_common';
import { categories, items } from './catalog';

/**
 * M13 (ARCHITECTURE §19.2, decision #147): per-branch menu availability overrides. REF,
 * branch-scoped. One live row per (branch, item) or (branch, category); exactly one target column
 * is set. No row, or is_available = true, means "available". Toggling never deletes: the row is
 * updated (version + 1, change_seq). Rows are not pulled as their own entity: the pull folds them
 * into the device's categories/items as `availableInBranch`, and every write also stamps the
 * TARGET row's change_seq (no version bump) so devices re-pull it.
 */
export const menuAvailability = pgTable(
  'menu_availability',
  {
    ...std(),
    changeSeq: changeSeq(),
    branchId: branchId(),
    itemId: uuid().references(() => items.id),
    categoryId: uuid().references(() => categories.id),
    isAvailable: boolean().notNull(),
  },
  (t) => [
    check('menu_availability_target_check', sql`num_nonnulls(${t.itemId}, ${t.categoryId}) = 1`),
    uniqueIndex('menu_availability_item_uq')
      .on(t.tenantId, t.branchId, t.itemId)
      .where(sql`${t.itemId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    uniqueIndex('menu_availability_category_uq')
      .on(t.tenantId, t.branchId, t.categoryId)
      .where(sql`${t.categoryId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index('menu_availability_tenant_branch_idx').on(t.tenantId, t.branchId),
    changeSeqIndex('menu_availability', t),
  ],
);
