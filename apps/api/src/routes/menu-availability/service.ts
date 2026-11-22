import {
  newId,
  type AvailabilityChange,
  type BranchAvailability,
  type SetAvailabilityBody,
} from '@diyaf/shared';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db, DbOrTx } from '../../db/client';
import { categories, items, menuAvailability } from '../../db/schema';
import { assertOwned, resolveBranchId } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';

/** Live items/categories the branch marked unavailable, sorted by id. */
export async function loadAvailability(
  tx: DbOrTx,
  tenantId: string,
  branchId: string,
): Promise<BranchAvailability> {
  const base = and(
    eq(menuAvailability.tenantId, tenantId),
    eq(menuAvailability.branchId, branchId),
    isNull(menuAvailability.deletedAt),
    eq(menuAvailability.isAvailable, false),
  );
  const itemRows = await tx
    .select({ id: items.id })
    .from(menuAvailability)
    .innerJoin(
      items,
      and(
        eq(items.id, menuAvailability.itemId),
        eq(items.tenantId, tenantId),
        isNull(items.deletedAt),
      ),
    )
    .where(and(base, isNotNull(menuAvailability.itemId)))
    .orderBy(asc(items.id));
  const catRows = await tx
    .select({ id: categories.id })
    .from(menuAvailability)
    .innerJoin(
      categories,
      and(
        eq(categories.id, menuAvailability.categoryId),
        eq(categories.tenantId, tenantId),
        isNull(categories.deletedAt),
      ),
    )
    .where(and(base, isNotNull(menuAvailability.categoryId)))
    .orderBy(asc(categories.id));
  return {
    branchId,
    unavailableCategoryIds: catRows.map((r) => r.id),
    unavailableItemIds: itemRows.map((r) => r.id),
  };
}

export async function getAvailability(
  db: Db,
  auth: UserAuth,
  branchId?: string,
): Promise<BranchAvailability> {
  const branch = await resolveBranchId(db, auth, branchId);
  return loadAvailability(db, auth.tenantId, branch);
}

/**
 * Upserts the override rows and stamps the target rows (no version bump on the target) so every
 * device re-pulls them. Shared by PUT /menu-availability and the demo seed (one code path, #151).
 */
export async function applyAvailabilityChanges(
  tx: DbOrTx,
  tenantId: string,
  branch: string,
  changeSeq: number,
  changes: AvailabilityChange[],
): Promise<void> {
  for (const c of changes) {
    const targetCond = c.itemId
      ? eq(menuAvailability.itemId, c.itemId)
      : eq(menuAvailability.categoryId, c.categoryId as string);
    const updated = await tx
      .update(menuAvailability)
      .set({
        isAvailable: c.isAvailable,
        version: sql`${menuAvailability.version} + 1`,
        changeSeq,
      })
      .where(
        and(
          eq(menuAvailability.tenantId, tenantId),
          eq(menuAvailability.branchId, branch),
          isNull(menuAvailability.deletedAt),
          targetCond,
        ),
      )
      .returning({ id: menuAvailability.id });
    if (updated.length === 0 && !c.isAvailable)
      await tx.insert(menuAvailability).values({
        id: newId(),
        tenantId: tenantId,
        changeSeq,
        branchId: branch,
        itemId: c.itemId ?? null,
        categoryId: c.categoryId ?? null,
        isAvailable: false,
      });
    // Re-pull trigger for every device: stamp the target (no version bump).
    if (c.itemId)
      await tx
        .update(items)
        .set({ changeSeq })
        .where(and(eq(items.id, c.itemId), eq(items.tenantId, tenantId)));
    else
      await tx
        .update(categories)
        .set({ changeSeq })
        .where(and(eq(categories.id, c.categoryId as string), eq(categories.tenantId, tenantId)));
  }
}

export async function setAvailability(
  db: Db,
  auth: UserAuth,
  branchId: string | undefined,
  body: SetAvailabilityBody,
): Promise<BranchAvailability> {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const branch = await resolveBranchId(tx, auth, branchId);
    const itemIds = body.changes.flatMap((c) => (c.itemId ? [c.itemId] : []));
    const catIds = body.changes.flatMap((c) => (c.categoryId ? [c.categoryId] : []));
    await assertOwned(tx, items, itemIds, auth.tenantId);
    await assertOwned(tx, categories, catIds, auth.tenantId);

    await applyAvailabilityChanges(tx, auth.tenantId, branch, changeSeq, body.changes);
    return loadAvailability(tx, auth.tenantId, branch);
  });
}
