import {
  businessDateOf,
  computeExpenseAmounts,
  isExpenseCategory,
  newId,
  type CreateExpenseInput,
  type ExpenseDto,
  type ExpensesPage,
  type ExpensesQuery,
  type PaidFrom,
} from '@diyaf/shared';
import { and, desc, eq, gte, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { Db, DbOrTx } from '../../db/client';
import { accounts, expenses, journalEntries, tenants, users } from '../../db/schema';
import { makeIdCursor, parseIdCursor } from '../../lib/cursor';
import {
  assertBranchActive,
  assertOwned,
  resolveBranchId,
  resolveReportBranch,
} from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { postEvent } from '../../services/posting';

const columns = {
  e: expenses,
  accCode: accounts.code,
  accNameAr: accounts.nameAr,
  accNameEn: accounts.nameEn,
  userNameAr: users.nameAr,
  userNameEn: users.nameEn,
  entryId: journalEntries.id,
};

/** Expense rows joined with their category, creator and 'expense' journal entry. */
function selectJoined(db: DbOrTx) {
  return db
    .select(columns)
    .from(expenses)
    .innerJoin(
      accounts,
      and(eq(accounts.id, expenses.accountId), eq(accounts.tenantId, expenses.tenantId)),
    )
    .innerJoin(users, and(eq(users.id, expenses.createdBy), eq(users.tenantId, expenses.tenantId)))
    .leftJoin(
      journalEntries,
      and(
        eq(journalEntries.tenantId, expenses.tenantId),
        eq(journalEntries.sourceType, 'expense'),
        eq(journalEntries.sourceId, expenses.id),
      ),
    );
}
type Joined = Awaited<ReturnType<typeof selectJoined>>[number];

function toDto(r: Joined): ExpenseDto {
  const e = r.e;
  return {
    id: e.id,
    branchId: e.branchId,
    expenseDate: e.expenseDate,
    accountId: e.accountId,
    account: { id: e.accountId, code: r.accCode, nameAr: r.accNameAr, nameEn: r.accNameEn },
    description: e.description,
    total: e.total,
    vatAmount: e.vatAmount,
    netAmount: e.netAmount,
    vatIncluded: e.vatAmount > 0,
    paidFrom: e.paidFrom as PaidFrom,
    supplierName: e.supplierName,
    supplierVatNumber: e.supplierVatNumber,
    reference: e.reference,
    createdBy: { id: e.createdBy, nameAr: r.userNameAr, nameEn: r.userNameEn },
    createdAt: e.createdAt.toISOString(),
    journalEntryId: r.entryId,
    version: e.version,
  };
}

async function loadDto(db: DbOrTx, tenantId: string, id: string): Promise<ExpenseDto> {
  const [row] = await selectJoined(db)
    .where(and(eq(expenses.id, id), eq(expenses.tenantId, tenantId)))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'Expense not found');
  return toDto(row);
}

/**
 * GET /expenses (§13.4): live rows ordered expense_date DESC, created_at DESC, id DESC. The cursor
 * stays `v1:<last id>`: the next page is the rows strictly before that row's
 * (expense_date, created_at, id) tuple, read in SQL (no timestamp precision loss), so old cursors
 * keep working. Live rows, summary over the whole filter. */
export async function listExpenses(
  db: Db,
  auth: UserAuth,
  q: ExpensesQuery,
): Promise<ExpensesPage> {
  const branchId = await resolveReportBranch(db, auth, q.branchId);
  const after = parseIdCursor(q.cursor);
  const filter: SQL | undefined = and(
    eq(expenses.tenantId, auth.tenantId),
    isNull(expenses.deletedAt),
    branchId ? eq(expenses.branchId, branchId) : undefined,
    q.from ? gte(expenses.expenseDate, q.from) : undefined,
    q.to ? lte(expenses.expenseDate, q.to) : undefined,
    q.accountId ? eq(expenses.accountId, q.accountId) : undefined,
    q.paidFrom ? eq(expenses.paidFrom, q.paidFrom) : undefined,
  );
  const rows = await selectJoined(db)
    .where(
      and(
        filter,
        after
          ? sql`(${expenses.expenseDate}, ${expenses.createdAt}, ${expenses.id}) < (
              select c.expense_date, c.created_at, c.id from expenses c
              where c.id = ${after} and c.tenant_id = ${auth.tenantId})`
          : undefined,
      ),
    )
    .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt), desc(expenses.id))
    .limit(q.limit + 1);
  const [sum] = await db
    .select({
      count: sql<number>`count(*)`.mapWith(Number),
      total: sql<number>`coalesce(sum(${expenses.total}), 0)::bigint`.mapWith(Number),
      vatAmount: sql<number>`coalesce(sum(${expenses.vatAmount}), 0)::bigint`.mapWith(Number),
      netAmount: sql<number>`coalesce(sum(${expenses.netAmount}), 0)::bigint`.mapWith(Number),
    })
    .from(expenses)
    .where(filter);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toDto),
    nextCursor: rows.length > q.limit && last ? makeIdCursor(last.e.id) : null,
    summary: sum ?? { count: 0, total: 0, vatAmount: 0, netAmount: 0 },
  };
}

/** GET /expenses/:id: live only; a branch-bound actor sees only its branch (404 otherwise). */
export async function getExpense(db: Db, auth: UserAuth, id: string): Promise<ExpenseDto> {
  const [row] = await selectJoined(db)
    .where(
      and(
        eq(expenses.id, id),
        eq(expenses.tenantId, auth.tenantId),
        isNull(expenses.deletedAt),
        auth.branchId ? eq(expenses.branchId, auth.branchId) : undefined,
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'Expense not found');
  return toDto(row);
}

const invalid = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', 'Request validation failed', [{ path: [field], message }]);

const idExists = () =>
  new AppError('CONFLICT', 'Expense id already exists', { reason: 'id_exists' });

/**
 * POST /expenses (§13.4, decision #102): one transaction; the server computes the VAT split.
 * Idempotent on `id`: a retry with the same payload returns the stored expense (`created: false`,
 * posted once); the same id with a different payload, a deleted expense, or an id owned by another
 * tenant is 409 id_exists (never the other tenant's row). Concurrent duplicates are settled by
 * INSERT ... ON CONFLICT DO NOTHING; only the inserting transaction posts.
 */
export async function createExpense(
  db: Db,
  auth: UserAuth,
  body: CreateExpenseInput,
): Promise<{ dto: ExpenseDto; created: boolean }> {
  return db.transaction(async (tx) => {
    const branchId = await resolveBranchId(tx, auth, body.branchId);

    await assertOwned(tx, accounts, [body.accountId], auth.tenantId);
    const [acc] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, body.accountId), eq(accounts.tenantId, auth.tenantId)))
      .limit(1);
    if (!acc || !isExpenseCategory(acc)) throw invalid('accountId', 'not_expense_category');

    const [tenant] = await tx
      .select({ timezone: tenants.timezone })
      .from(tenants)
      .where(eq(tenants.id, auth.tenantId))
      .limit(1);
    if (!tenant) throw new AppError('NOT_FOUND', 'Tenant not found');
    if (body.expenseDate > businessDateOf(new Date(), tenant.timezone))
      throw invalid('expenseDate', 'future_date');

    const id = body.id ?? newId();
    const amounts = computeExpenseAmounts(body.total, body.vatIncluded);

    const replay = async (): Promise<{ dto: ExpenseDto; created: boolean }> => {
      const [prev] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!prev || prev.tenantId !== auth.tenantId || prev.deletedAt) throw idExists();
      const same =
        prev.branchId === branchId &&
        prev.accountId === body.accountId &&
        prev.expenseDate === body.expenseDate &&
        prev.total === amounts.total &&
        prev.vatAmount === amounts.vatAmount &&
        prev.paidFrom === body.paidFrom &&
        prev.description === body.description;
      if (!same) throw idExists();
      return { dto: await loadDto(tx, auth.tenantId, id), created: false };
    };

    const [taken] = await tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.id, id));
    if (taken) return replay();
    await assertBranchActive(tx, auth.tenantId, branchId);

    const inserted = await tx
      .insert(expenses)
      .values({
        id,
        tenantId: auth.tenantId,
        branchId,
        expenseDate: body.expenseDate,
        accountId: body.accountId,
        description: body.description,
        total: amounts.total,
        vatAmount: amounts.vatAmount,
        netAmount: amounts.netAmount,
        paidFrom: body.paidFrom,
        supplierName: body.supplierName ?? null,
        supplierVatNumber: body.supplierVatNumber ?? null,
        reference: body.reference ?? null,
        createdBy: auth.userId,
      })
      .onConflictDoNothing({ target: expenses.id })
      .returning({ id: expenses.id });
    if (inserted.length === 0) return replay(); // lost the race: the winner has committed
    const out = await postEvent(tx, auth, { sourceType: 'expense', expenseId: id });
    if (out.status !== 'posted')
      throw new AppError('INTERNAL', `Expense posting ${out.status}`, undefined);
    return { dto: await loadDto(tx, auth.tenantId, id), created: true };
  });
}

/** DELETE /expenses/:id: soft delete + reversal entry, one transaction (decisions #101, #102). */
export async function deleteExpense(db: Db, auth: UserAuth, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .update(expenses)
      .set({
        deletedAt: new Date(),
        deletedBy: auth.userId,
        version: sql`${expenses.version} + 1`,
      })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.tenantId, auth.tenantId),
          isNull(expenses.deletedAt),
          auth.branchId ? eq(expenses.branchId, auth.branchId) : undefined,
        ),
      )
      .returning({ id: expenses.id });
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'Expense not found');
    const out = await postEvent(tx, auth, {
      sourceType: 'reversal',
      reverses: { sourceType: 'expense', sourceId: id },
    });
    if (out.status === 'failed') throw new AppError('INTERNAL', `Reversal posting failed`);
  });
}
