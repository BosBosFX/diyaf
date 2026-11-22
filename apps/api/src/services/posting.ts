import {
  buildJournalEntry,
  newId,
  PostingError,
  type CashMovementPostingInput,
  type JournalEntryDraft,
  type OpeningBalancePostingInput,
  type PaidFrom,
  type PostingErrorCode,
  type PostingEventInput,
  type PostingPayment,
  type ReversalPostingInput,
} from '@diyaf/shared';
import { and, asc, eq, isNull, inArray } from 'drizzle-orm';
import type { Tx } from '../db/client';
import {
  accounts,
  branches,
  cashMovements,
  devices,
  expenses,
  invoices,
  journalEntries,
  journalLines,
  orderLines,
  payments,
  shifts,
} from '../db/schema';

/**
 * Accounting posting hook (ARCHITECTURE §5.4.11, contract §13.2). Called inside the caller's
 * transaction after its writes:
 *   push: settle → 'sale', refund → 'refund', shift.open → 'shift_open', shift.close →
 *   'shift_close' (+ 'shift_variance' when variance ≠ 0), cash_movement.create → 'cash_in'|'cash_out';
 *   expenses: POST → 'expense', DELETE → 'reversal' (of the expense's entry);
 *   scripts: db:backfill-postings (every source without an entry);
 *   seed: seedOpeningBalances → 'opening_balance' (never backfilled).
 */
export type PostingEvent =
  | { sourceType: 'sale' | 'refund'; invoiceId: string }
  | { sourceType: 'cash_in' | 'cash_out'; cashMovementId: string }
  | { sourceType: 'shift_open' | 'shift_close' | 'shift_variance'; shiftId: string }
  | { sourceType: 'expense'; expenseId: string }
  /**
   * Reverses the entry with (source_type, source_id): an expense (DELETE /expenses/:id) or, M14
   * (#161), the branch's current opening entry (PUT /opening-balances; sourceId = its document id).
   */
  | {
      sourceType: 'reversal';
      reverses: { sourceType: 'expense' | 'opening_balance'; sourceId: string };
    }
  /**
   * M4.5 (#112), no source table: carries the shared input itself. source_id = openingBalance.id
   * (the seed passes the branch id). loadEvent checks the branch is the tenant's (else
   * SOURCE_NOT_FOUND) and passes the input through unchanged.
   */
  | { sourceType: 'opening_balance'; openingBalance: OpeningBalancePostingInput };

/**
 * Never throws for domain problems (fiscal push ops must not be rejected by accounting, #23/#80);
 * DB/connection errors propagate unchanged (push classifies them, §5.3 step 6).
 *  - posted:  entry + lines inserted.
 *  - exists:  an entry for (tenant, source_type, source_id) already exists (idempotent replay/backfill).
 *  - empty:   shared buildJournalEntry returned null (all amounts 0), or a reversal with no
 *             original entry; nothing inserted.
 *  - failed:  SOURCE_NOT_FOUND (row missing in the tenant), ACCOUNT_MISSING (a system key not seeded
 *             for the tenant) or a shared PostingError code; logged at `error` with the event.
 *             Push handlers then add warning `POSTING_FAILED` to sync_ops.result.warnings; the
 *             expense routes throw AppError INTERNAL (rolls the expense back).
 */
export type PostingOutcome =
  | { status: 'posted'; entryId: string }
  | { status: 'exists' }
  | { status: 'empty' }
  | {
      status: 'failed';
      code: PostingErrorCode | 'SOURCE_NOT_FOUND' | 'ACCOUNT_MISSING';
      message: string;
    };

type Failed = Extract<PostingOutcome, { status: 'failed' }>;
const fail = (code: Failed['code'], message: string): Failed => ({
  status: 'failed',
  code,
  message,
});

/** What `loadEvent` yields: the shared input, or an early outcome (failed/empty). */
type Loaded = { input: PostingEventInput } | { outcome: PostingOutcome };

/** The (tenant, source_type, source_id) of the entry this event will create. */
function sourceKey(event: PostingEvent): { sourceType: string; sourceId: string } {
  switch (event.sourceType) {
    case 'sale':
    case 'refund':
      return { sourceType: event.sourceType, sourceId: event.invoiceId };
    case 'cash_in':
    case 'cash_out':
      return { sourceType: event.sourceType, sourceId: event.cashMovementId };
    case 'shift_open':
    case 'shift_close':
    case 'shift_variance':
      return { sourceType: event.sourceType, sourceId: event.shiftId };
    case 'expense':
      return { sourceType: 'expense', sourceId: event.expenseId };
    case 'reversal':
      return { sourceType: 'reversal', sourceId: event.reverses.sourceId };
    case 'opening_balance':
      return { sourceType: 'opening_balance', sourceId: event.openingBalance.id };
  }
}

async function loadEvent(tx: Tx, tenantId: string, event: PostingEvent): Promise<Loaded> {
  switch (event.sourceType) {
    case 'opening_balance': {
      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.id, event.openingBalance.branchId), eq(branches.tenantId, tenantId)))
        .limit(1);
      if (!branch)
        return { outcome: fail('SOURCE_NOT_FOUND', `branch ${event.openingBalance.branchId}`) };
      return { input: { sourceType: 'opening_balance', openingBalance: event.openingBalance } };
    }
    case 'sale':
    case 'refund': {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, event.invoiceId), eq(invoices.tenantId, tenantId)))
        .limit(1);
      if (!inv) return { outcome: fail('SOURCE_NOT_FOUND', `invoice ${event.invoiceId}`) };
      const wantType = event.sourceType === 'sale' ? 'simplified' : 'credit_note';
      if (inv.type !== wantType)
        return {
          outcome: fail('INCONSISTENT_INPUT', `invoice ${inv.id} is ${inv.type}, not ${wantType}`),
        };
      const pays = await tx
        .select({ kind: payments.kind, method: payments.method, amount: payments.amount })
        .from(payments)
        .where(
          and(
            eq(payments.tenantId, tenantId),
            eq(payments.orderId, inv.orderId),
            eq(payments.invoiceId, inv.id),
          ),
        )
        .orderBy(asc(payments.createdAt), asc(payments.id));
      const doc = {
        id: inv.id,
        branchId: inv.branchId,
        businessDate: inv.businessDate,
        invoiceNumber: inv.invoiceNumber,
        grossTotal: inv.grossTotal,
        discountTotal: inv.discountTotal,
        total: inv.total,
        vatTotal: inv.vatTotal,
        netTotal: inv.netTotal,
        payments: pays as PostingPayment[],
      };
      if (event.sourceType === 'refund')
        return { input: { sourceType: 'refund', creditNote: doc } };
      const lines = await tx
        .select({
          gross: orderLines.gross,
          total: orderLines.total,
          net: orderLines.net,
          vat: orderLines.vat,
          vatRateBp: orderLines.vatRateBp,
        })
        .from(orderLines)
        .where(
          and(
            eq(orderLines.tenantId, tenantId),
            eq(orderLines.orderId, inv.orderId),
            isNull(orderLines.deletedAt),
          ),
        )
        .orderBy(asc(orderLines.lineNo));
      return { input: { sourceType: 'sale', invoice: { ...doc, lines } } };
    }
    case 'cash_in':
    case 'cash_out': {
      const [m] = await tx
        .select({
          id: cashMovements.id,
          branchId: cashMovements.branchId,
          businessDate: cashMovements.businessDate,
          type: cashMovements.type,
          amount: cashMovements.amount,
          reason: cashMovements.reason,
        })
        .from(cashMovements)
        .where(
          and(eq(cashMovements.id, event.cashMovementId), eq(cashMovements.tenantId, tenantId)),
        )
        .limit(1);
      if (!m) return { outcome: fail('SOURCE_NOT_FOUND', `cash movement ${event.cashMovementId}`) };
      return {
        input: {
          sourceType: event.sourceType,
          cashMovement: { ...m, type: m.type as CashMovementPostingInput['type'] },
        },
      };
    }
    case 'shift_open':
    case 'shift_close':
    case 'shift_variance': {
      const [s] = await tx
        .select({
          id: shifts.id,
          branchId: shifts.branchId,
          businessDate: shifts.businessDate,
          openingFloat: shifts.openingFloat,
          countedCash: shifts.countedCash,
          variance: shifts.variance,
          deviceCode: devices.code,
        })
        .from(shifts)
        .innerJoin(devices, and(eq(devices.id, shifts.deviceId), eq(devices.tenantId, tenantId)))
        .where(and(eq(shifts.id, event.shiftId), eq(shifts.tenantId, tenantId)))
        .limit(1);
      if (!s) return { outcome: fail('SOURCE_NOT_FOUND', `shift ${event.shiftId}`) };
      return { input: { sourceType: event.sourceType, shift: s } };
    }
    case 'expense': {
      const [e] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, event.expenseId), eq(expenses.tenantId, tenantId)))
        .limit(1);
      if (!e) return { outcome: fail('SOURCE_NOT_FOUND', `expense ${event.expenseId}`) };
      return {
        input: {
          sourceType: 'expense',
          expense: {
            id: e.id,
            branchId: e.branchId,
            expenseDate: e.expenseDate,
            accountId: e.accountId,
            description: e.description,
            total: e.total,
            vatAmount: e.vatAmount,
            netAmount: e.netAmount,
            paidFrom: e.paidFrom as PaidFrom,
          },
        },
      };
    }
    case 'reversal': {
      const [orig] = await tx
        .select()
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.tenantId, tenantId),
            eq(journalEntries.sourceType, event.reverses.sourceType),
            eq(journalEntries.sourceId, event.reverses.sourceId),
          ),
        )
        .limit(1);
      if (!orig) return { outcome: { status: 'empty' } };
      const lines = await tx
        .select({
          accountId: journalLines.accountId,
          debit: journalLines.debit,
          credit: journalLines.credit,
          memo: journalLines.memo,
        })
        .from(journalLines)
        .where(and(eq(journalLines.tenantId, tenantId), eq(journalLines.entryId, orig.id)))
        .orderBy(asc(journalLines.lineNo));
      return {
        input: {
          sourceType: 'reversal',
          original: {
            id: orig.id,
            sourceType: orig.sourceType as ReversalPostingInput['sourceType'],
            sourceId: orig.sourceId,
            branchId: orig.branchId,
            entryDate: orig.entryDate,
            memo: orig.memo,
            lines,
          },
        },
      };
    }
  }
}

/** Resolves `{key}` line accounts to ids via accounts.system_key; returns the missing keys. */
async function resolveAccounts(
  tx: Tx,
  tenantId: string,
  draft: JournalEntryDraft,
): Promise<{ ids: Map<string, string>; missing: string[] }> {
  const keys = [
    ...new Set(draft.lines.flatMap((l) => ('key' in l.account ? [l.account.key] : []))),
  ];
  const ids = new Map<string, string>();
  if (keys.length > 0) {
    const rows = await tx
      .select({ id: accounts.id, systemKey: accounts.systemKey })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, tenantId),
          isNull(accounts.deletedAt),
          inArray(accounts.systemKey, keys),
        ),
      );
    for (const r of rows) if (r.systemKey) ids.set(r.systemKey, r.id);
  }
  return { ids, missing: keys.filter((k) => !ids.has(k)) };
}

/**
 * Posts one accounting event inside the caller's transaction (contract §13.2, decision #100).
 * Loads the source rows (tenant-scoped), builds the draft with the shared `buildJournalEntry`,
 * resolves system accounts by key and inserts the entry ON CONFLICT DO NOTHING on
 * (tenant_id, source_type, source_id). Domain problems come back as an outcome, never a throw;
 * DB errors propagate. The entry's branch is the SOURCE ROW's branch, not auth.branchId;
 * `auth.branchId` is optional (seed, backfill and tenant-wide expense actors may have none).
 * Expense routes: POST requires 'posted'; DELETE (reversal) fails only on 'failed' and accepts
 * 'empty' (no original entry to reverse).
 */
export async function postEvent(
  tx: Tx,
  auth: { tenantId: string; branchId?: string | null },
  event: PostingEvent,
): Promise<PostingOutcome> {
  const { tenantId } = auth;
  const key = sourceKey(event);

  const [prior] = await tx
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.sourceType, key.sourceType),
        eq(journalEntries.sourceId, key.sourceId),
      ),
    )
    .limit(1);
  if (prior) return { status: 'exists' };

  const outcome = await build(tx, tenantId, event);
  if (outcome.status === 'failed' && process.env.NODE_ENV !== 'test')
    console.error('posting failed', { tenantId, event, code: outcome.code, msg: outcome.message });
  return outcome;
}

async function build(tx: Tx, tenantId: string, event: PostingEvent): Promise<PostingOutcome> {
  const loaded = await loadEvent(tx, tenantId, event);
  if ('outcome' in loaded) return loaded.outcome;

  let draft: JournalEntryDraft | null;
  try {
    draft = buildJournalEntry(loaded.input);
  } catch (err) {
    if (err instanceof PostingError) return fail(err.code, err.message);
    throw err;
  }
  if (!draft) return { status: 'empty' };

  const { ids, missing } = await resolveAccounts(tx, tenantId, draft);
  if (missing.length > 0) return fail('ACCOUNT_MISSING', `accounts missing: ${missing.join(', ')}`);

  const entryId = newId();
  const [row] = await tx
    .insert(journalEntries)
    .values({
      id: entryId,
      tenantId,
      branchId: draft.branchId,
      entryDate: draft.entryDate,
      sourceType: draft.sourceType,
      sourceId: draft.sourceId,
      memo: draft.memo,
      total: draft.total,
      reversesEntryId: draft.reversesEntryId,
    })
    .onConflictDoNothing({
      target: [journalEntries.tenantId, journalEntries.sourceType, journalEntries.sourceId],
    })
    .returning({ id: journalEntries.id });
  if (!row) return { status: 'exists' };

  await tx.insert(journalLines).values(
    draft.lines.map((l) => ({
      id: newId(),
      tenantId,
      entryId: row.id,
      lineNo: l.lineNo,
      accountId: 'key' in l.account ? (ids.get(l.account.key) as string) : l.account.id,
      debit: l.debit,
      credit: l.credit,
      memo: l.memo,
    })),
  );
  return { status: 'posted', entryId: row.id };
}
