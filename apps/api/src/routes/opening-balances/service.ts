import {
  isOpeningBalanceAccount,
  openingBalanceNormalSide,
  businessDateOf,
  type OpeningBalanceState,
  type PutOpeningBalanceBody,
} from '@diyaf/shared';
import { and, asc, desc, eq, inArray, isNull, min, sql } from 'drizzle-orm';
import type { Db, DbOrTx, Tx } from '../../db/client';
import {
  accounts,
  branches,
  cashMovements,
  expenses,
  invoices,
  journalEntries,
  journalLines,
  shifts,
  tenants,
} from '../../db/schema';
import { assertBranchActive } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { postEvent } from '../../services/posting';

type Account = typeof accounts.$inferSelect;
const offered = (a: Account) =>
  a.isActive &&
  isOpeningBalanceAccount({
    type: a.type,
    isPostable: a.isPostable,
    isActive: a.isActive,
    systemKey: a.systemKey,
    deletedAt: a.deletedAt,
  });

async function currentEntry(tx: DbOrTx, tenantId: string, branchId: string) {
  const rows = await tx
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.branchId, branchId),
        eq(journalEntries.sourceType, 'opening_balance'),
      ),
    )
    .orderBy(desc(journalEntries.createdAt), desc(journalEntries.id));
  if (rows.length === 0)
    return { current: null, reversed: [] as { e: (typeof rows)[number]; at: Date }[] };
  const revs = await tx
    .select({ of: journalEntries.reversesEntryId, at: journalEntries.createdAt })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.sourceType, 'reversal'),
        inArray(
          journalEntries.reversesEntryId,
          rows.map((r) => r.id),
        ),
      ),
    );
  const reversedAt = new Map(revs.map((r) => [r.of, r.at]));
  const current = rows.find((r) => !reversedAt.has(r.id)) ?? null;
  const reversed = rows
    .filter((r) => reversedAt.has(r.id))
    .map((e) => ({ e, at: reversedAt.get(e.id) as Date }));
  return { current, reversed };
}

async function activity(tx: DbOrTx, tenantId: string, branchId: string) {
  const [inv] = await tx
    .select({ d: min(invoices.businessDate), n: sql<number>`count(*)`.mapWith(Number) })
    .from(invoices)
    .where(and(eq(invoices.tenantId, tenantId), eq(invoices.branchId, branchId)));
  const [sh] = await tx
    .select({ d: min(shifts.businessDate) })
    .from(shifts)
    .where(and(eq(shifts.tenantId, tenantId), eq(shifts.branchId, branchId)));
  const [cm] = await tx
    .select({ d: min(cashMovements.businessDate) })
    .from(cashMovements)
    .where(and(eq(cashMovements.tenantId, tenantId), eq(cashMovements.branchId, branchId)));
  const [ex] = await tx
    .select({ d: min(expenses.expenseDate) })
    .from(expenses)
    .where(and(eq(expenses.tenantId, tenantId), eq(expenses.branchId, branchId)));
  const ds = [inv?.d, sh?.d, cm?.d, ex?.d].filter((d): d is string => !!d).sort();
  return { locked: (inv?.n ?? 0) > 0, earliest: ds[0] ?? null };
}

export async function loadState(
  tx: DbOrTx,
  tenantId: string,
  branchId: string,
): Promise<OpeningBalanceState> {
  const [t] = await tx
    .select({ tz: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const today = businessDateOf(new Date(), t?.tz ?? 'Asia/Riyadh');
  const { locked, earliest } = await activity(tx, tenantId, branchId);
  const { current, reversed } = await currentEntry(tx, tenantId, branchId);

  const accs = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), isNull(accounts.deletedAt)))
    .orderBy(asc(accounts.code));

  let entry: OpeningBalanceState['current'] = null;
  if (current) {
    const lines = await tx
      .select({
        l: journalLines,
        code: accounts.code,
        nameAr: accounts.nameAr,
        nameEn: accounts.nameEn,
        type: accounts.type,
        systemKey: accounts.systemKey,
      })
      .from(journalLines)
      .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(and(eq(journalLines.tenantId, tenantId), eq(journalLines.entryId, current.id)))
      .orderBy(asc(journalLines.lineNo));
    const eq_ = lines.find((r) => r.systemKey === 'opening_equity');
    entry = {
      entryId: current.id,
      documentId: current.sourceId,
      entryDate: current.entryDate,
      memo: current.memo,
      postedAt: current.createdAt.toISOString(),
      lines: lines
        .filter((r) => r.systemKey !== 'opening_equity')
        .map((r) => ({
          accountId: r.l.accountId,
          code: r.code,
          nameAr: r.nameAr,
          nameEn: r.nameEn,
          type: r.type as OpeningBalanceState['accounts'][number]['type'],
          debit: r.l.debit,
          credit: r.l.credit,
        })),
      equity: { debit: eq_?.l.debit ?? 0, credit: eq_?.l.credit ?? 0 },
      total: current.total,
    };
  }
  return {
    branchId,
    current: entry,
    locked,
    earliestActivityDate: earliest,
    maxEntryDate: earliest && earliest < today ? earliest : today,
    accounts: accs.filter(offered).map((a) => ({
      id: a.id,
      code: a.code,
      nameAr: a.nameAr,
      nameEn: a.nameEn,
      type: a.type as OpeningBalanceState['accounts'][number]['type'],
      systemKey: a.systemKey,
      normalSide: openingBalanceNormalSide(a.type),
    })),
    history: reversed.map(({ e, at }) => ({
      entryId: e.id,
      entryDate: e.entryDate,
      memo: e.memo,
      total: e.total,
      postedAt: e.createdAt.toISOString(),
      reversedAt: at.toISOString(),
    })),
  };
}

const issue = (path: (string | number)[], message: string) => ({ path, message });

export async function putOpeningBalance(
  db: Db,
  auth: UserAuth,
  branchId: string,
  body: PutOpeningBalanceBody,
): Promise<OpeningBalanceState> {
  return db.transaction(async (tx: Tx) => {
    const { tenantId } = auth;
    // 1. serialise saves per branch
    const [b] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(eq(branches.id, branchId), eq(branches.tenantId, tenantId), isNull(branches.deletedAt)),
      )
      .for('update');
    if (!b) throw new AppError('NOT_FOUND', 'Branch not found');
    await assertBranchActive(tx, tenantId, branchId);

    const { current, reversed } = await currentEntry(tx, tenantId, branchId);

    // 2. idempotency on the document id
    const [dup] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.tenantId, tenantId),
          eq(journalEntries.sourceType, 'opening_balance'),
          eq(journalEntries.sourceId, body.id),
        ),
      )
      .limit(1);
    if (dup) {
      if (current && current.id === dup.id) return loadState(tx, tenantId, branchId);
      throw new AppError('CONFLICT', 'Record already exists', { reason: 'id_exists' });
    }

    // A retried all-zero clear leaves no entry of its own: no current entry, nothing to post,
    // and it replaces an entry this branch already reversed -> the same 200 state.
    if (
      !current &&
      body.replacesEntryId &&
      body.lines.every((l) => l.debit === 0 && l.credit === 0) &&
      reversed.some(({ e }) => e.id === body.replacesEntryId)
    )
      return loadState(tx, tenantId, branchId);

    // 3. optimistic concurrency
    if ((current?.id ?? null) !== body.replacesEntryId)
      throw new AppError('CONFLICT', 'Opening balances changed', {
        reason: 'stale_opening_balance',
        currentEntryId: current?.id ?? null,
      });

    // 4. validation
    const state = await loadState(tx, tenantId, branchId);
    const issues: { path: (string | number)[]; message: string }[] = [];
    const today = businessDateOf(new Date(), await tenantTz(tx, tenantId));
    const keepsDate = state.locked && current && body.entryDate === current.entryDate;
    if (!keepsDate && body.entryDate > state.maxEntryDate)
      issues.push(
        issue(
          ['entryDate'],
          body.entryDate > today ? 'future_date' : 'opening_date_after_activity',
        ),
      );
    if (state.locked && current && body.entryDate !== current.entryDate)
      issues.push(issue(['entryDate'], 'opening_date_locked'));
    if (state.locked && (body.memo ?? '').length < 3)
      issues.push(issue(['memo'], 'reason_required'));
    const allowed = new Set(state.accounts.map((a) => a.id));
    body.lines.forEach((l, i) => {
      if (!allowed.has(l.accountId))
        issues.push(issue(['lines', i, 'accountId'], 'not_opening_balance_account'));
    });
    if (issues.length > 0)
      throw new AppError('VALIDATION_FAILED', 'Request validation failed', issues);

    // 5. reversal of the current entry + the new one
    if (current) {
      const rev = await postEvent(tx, auth, {
        sourceType: 'reversal',
        reverses: { sourceType: 'opening_balance', sourceId: current.sourceId },
      });
      if (rev.status !== 'posted')
        throw new AppError('INTERNAL', 'Opening balance reversal failed');
    }
    const posted = await postEvent(tx, auth, {
      sourceType: 'opening_balance',
      openingBalance: {
        id: body.id,
        branchId,
        entryDate: body.entryDate,
        memo: body.memo,
        lines: body.lines
          .filter((l) => l.debit > 0 || l.credit > 0)
          .map((l) => ({ account: { id: l.accountId }, debit: l.debit, credit: l.credit })),
      },
    });
    if (posted.status !== 'posted' && posted.status !== 'empty')
      throw new AppError('INTERNAL', 'Opening balance posting failed');
    return loadState(tx, tenantId, branchId);
  });
}

async function tenantTz(tx: DbOrTx, tenantId: string): Promise<string> {
  const [t] = await tx
    .select({ tz: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return t?.tz ?? 'Asia/Riyadh';
}
