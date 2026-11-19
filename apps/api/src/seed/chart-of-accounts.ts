import { CHART_OF_ACCOUNTS, newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { accounts } from '../db/schema';

/**
 * Inserts every chart-of-accounts key the tenant lacks (ARCHITECTURE §13.1, decision #96).
 * `system_key = key`, `parent_id` resolved by the parent's key. Never renames, re-parents or
 * deletes an existing row, so it is idempotent. Accounts are not REF rows (no change_seq).
 * Matches by system_key only (soft-deleted rows included, so a deleted account is not recreated
 * and then tripped over by the unique indexes).
 */
export async function seedChartOfAccounts(
  tx: DbOrTx,
  tenantId: string,
): Promise<{ created: number }> {
  const existing = await tx
    .select({ id: accounts.id, systemKey: accounts.systemKey })
    .from(accounts)
    .where(eq(accounts.tenantId, tenantId));
  const idByKey = new Map<string, string>();
  for (const r of existing) if (r.systemKey) idByKey.set(r.systemKey, r.id);

  const rows: (typeof accounts.$inferInsert)[] = [];
  for (const a of CHART_OF_ACCOUNTS) {
    if (idByKey.has(a.key)) continue;
    const id = newId();
    idByKey.set(a.key, id);
    rows.push({
      id,
      tenantId,
      code: a.code,
      nameAr: a.nameAr,
      nameEn: a.nameEn,
      type: a.type,
      parentId: a.parentKey ? (idByKey.get(a.parentKey) ?? null) : null,
      isPostable: a.isPostable,
      systemKey: a.key,
    });
  }
  // Parents precede children in CHART_OF_ACCOUNTS, so one multi-row insert satisfies the FK
  // (the parent's row is earlier in the same statement or already stored).
  if (rows.length > 0) await tx.insert(accounts).values(rows);
  return { created: rows.length };
}
