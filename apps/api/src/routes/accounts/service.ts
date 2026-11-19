import {
  isExpenseCategory,
  type AccountDto,
  type AccountsList,
  type AccountsQuery,
} from '@diyaf/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { accounts } from '../../db/schema';
import type { UserAuth } from '../../plugins/auth';

type AccountRow = typeof accounts.$inferSelect;

export function toAccountDto(r: AccountRow): AccountDto {
  return {
    id: r.id,
    code: r.code,
    nameAr: r.nameAr,
    nameEn: r.nameEn,
    type: r.type as AccountDto['type'],
    parentId: r.parentId,
    isPostable: r.isPostable,
    systemKey: r.systemKey,
    isActive: r.isActive,
    isExpenseCategory: isExpenseCategory(r),
  };
}

/** GET /accounts (§13.4): the tenant's live accounts by code; filters combine with AND. */
export async function listAccounts(
  db: DbOrTx,
  auth: UserAuth,
  q: AccountsQuery,
): Promise<AccountsList> {
  const rows = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.tenantId, auth.tenantId),
        isNull(accounts.deletedAt),
        q.type ? eq(accounts.type, q.type) : undefined,
        q.postable === undefined ? undefined : eq(accounts.isPostable, q.postable),
      ),
    )
    .orderBy(asc(accounts.code));
  const items = rows.map(toAccountDto);
  return {
    items:
      q.expenseCategory === undefined
        ? items
        : items.filter((a) => a.isExpenseCategory === q.expenseCategory),
  };
}
