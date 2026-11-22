import { z } from 'zod';
import {
  businessDateSchema,
  calendarDateSchema,
  halalasSchema,
  isoDateTimeSchema,
  uuidSchema,
} from './common';
import { accountTypeSchema } from './accounts';

/*
 * M14 opening balances per branch (ARCHITECTURE §20.5, decisions #161, #162).
 *
 * A branch has at most ONE current opening entry: the latest journal_entries row with
 * source_type 'opening_balance' in that branch that no 'reversal' entry reverses
 * (reverses_entry_id). Its source_id is the opening document id (UUIDv7 from the client; the demo
 * seed's entries use the branch id, #112/#151, and are current entries like any other).
 * No new table: lines are read back from journal_lines (minus the balancing opening_equity line).
 *
 * Saving ALWAYS = (reversal of the current entry, if any) + (a new opening_balance entry), both
 * posted by the shared rules through postEvent in one transaction, both dated the opening date
 * (a reversal keeps the original's entryDate, #101). Manual journal entries stay impossible.
 *
 * Policy (#161):
 *  - Before the branch's first sale (`locked` false = no invoice of any type in the branch,
 *    soft-deleted included): free edit; entryDate may change (≤ maxEntryDate); memo optional.
 *  - After it (`locked` true): a CORRECTION. memo (the reason) is required, and the entryDate is
 *    fixed to the current entry's date (or ≤ maxEntryDate when the branch traded with no opening
 *    entry yet). The correction restates the opening; P&L and the VAT return are unaffected
 *    (balance-sheet accounts only).
 *
 * Auth (both routes): owner|admin, amr=pwd (ACCOUNTING_REPORT_ROLES); branch via resolveBranchId
 * (branch-bound → own branch, another → 403 branch_scope; tenant-wide → ?branchId= or the default
 * branch). PUT on an inactive branch → 400 branch_inactive.
 */

/** One stored opening line as shown in the form (journal line + account), never the equity line. */
export const openingBalanceLineDtoSchema = z.object({
  accountId: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  type: accountTypeSchema,
  debit: halalasSchema,
  credit: halalasSchema,
});
export type OpeningBalanceLineDto = z.infer<typeof openingBalanceLineDtoSchema>;

/** An account the form may offer: shared isOpeningBalanceAccount(row) is true. */
export const openingBalanceAccountDtoSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  type: accountTypeSchema,
  systemKey: z.string().nullable(),
  /** shared openingBalanceNormalSide(type): asset → 'debit', liability/equity → 'credit'. */
  normalSide: z.enum(['debit', 'credit']),
});
export type OpeningBalanceAccountDto = z.infer<typeof openingBalanceAccountDtoSchema>;

export const openingBalanceEntryDtoSchema = z.object({
  /** journal_entries.id of the current entry (send it back as replacesEntryId). */
  entryId: uuidSchema,
  /** journal_entries.source_id = the opening document id. */
  documentId: uuidSchema,
  entryDate: businessDateSchema,
  memo: z.string().nullable(),
  postedAt: isoDateTimeSchema,
  lines: z.array(openingBalanceLineDtoSchema),
  /** The balancing opening_equity line (exactly one side > 0, or both 0 when lines net to 0). */
  equity: z.object({ debit: halalasSchema, credit: halalasSchema }),
  /** Σ debits of the whole entry (journal_entries.total). */
  total: halalasSchema,
});
export type OpeningBalanceEntryDto = z.infer<typeof openingBalanceEntryDtoSchema>;

/** GET /opening-balances?branchId= and the PUT response. */
export const openingBalanceStateSchema = z.object({
  branchId: uuidSchema,
  current: openingBalanceEntryDtoSchema.nullable(),
  /** True once the branch has any invoice (simplified or credit note). */
  locked: z.boolean(),
  /**
   * Earliest dated activity in the BRANCH (min of invoices/shifts/cash movements business_date and
   * expenses expense_date, soft-deleted included), or null.
   */
  earliestActivityDate: businessDateSchema.nullable(),
  /** min(today in the tenant timezone, earliestActivityDate): the latest allowed entryDate. */
  maxEntryDate: businessDateSchema,
  /** Accounts offered by the form (live, active, postable, isOpeningBalanceAccount), by code. */
  accounts: z.array(openingBalanceAccountDtoSchema),
  /** Earlier (reversed) opening entries of this branch, newest first, for the "history" list. */
  history: z.array(
    z.object({
      entryId: uuidSchema,
      entryDate: businessDateSchema,
      memo: z.string().nullable(),
      total: halalasSchema,
      postedAt: isoDateTimeSchema,
      reversedAt: isoDateTimeSchema,
    }),
  ),
});
export type OpeningBalanceState = z.infer<typeof openingBalanceStateSchema>;

export const MAX_OPENING_BALANCE_LINES = 50;

/** One input line: exactly one side > 0, or both 0 (dropped). */
export const openingBalanceLineInputSchema = z
  .object({ accountId: uuidSchema, debit: halalasSchema, credit: halalasSchema })
  .refine((l) => !(l.debit > 0 && l.credit > 0), { message: 'both_sides', path: ['credit'] });
export type OpeningBalanceLineInput = z.infer<typeof openingBalanceLineInputSchema>;

/**
 * PUT /opening-balances?branchId=. One transaction:
 *  1. lock the branch row (SELECT … FOR UPDATE); assertBranchActive.
 *  2. Idempotency: an opening_balance entry with source_id = `id` exists in the tenant → it is this
 *     branch's current entry → 200 state (replay); otherwise → 409 CONFLICT { reason: 'id_exists' }.
 *  3. `replacesEntryId` must equal the current entry id (null = none) → else 409 CONFLICT
 *     { reason: 'stale_opening_balance', currentEntryId }.
 *  4. Validation → 400 VALIDATION_FAILED issues: `future_date` / `opening_date_after_activity`
 *     (entryDate > maxEntryDate) at ['entryDate']; `opening_date_locked` (locked, a current entry
 *     exists and entryDate ≠ its date); `reason_required` at ['memo'] (locked and memo empty);
 *     `not_opening_balance_account` at ['lines', i, 'accountId'] (not the tenant's, deleted,
 *     inactive, non-postable, or not isOpeningBalanceAccount); `duplicate_account` at ['lines'].
 *  5. current → postEvent(reversal { sourceType: 'opening_balance', sourceId: current.documentId })
 *     must be 'posted'; then postEvent(opening_balance { id, branchId, entryDate, memo, lines with
 *     account { id } }) must be 'posted' or 'empty' (every amount 0 = clear: no new entry, current
 *     becomes null). Anything else → 500 INTERNAL, rollback.
 * → 200 OpeningBalanceState.
 */
export const putOpeningBalanceBodySchema = z
  .object({
    /** New opening document id (client UUIDv7) = the new entry's source_id. */
    id: uuidSchema,
    replacesEntryId: uuidSchema.nullable(),
    entryDate: calendarDateSchema,
    /** Required (3..200 after trim) when the branch is locked; else optional. */
    memo: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .transform((v) => (v === '' ? null : v)),
    lines: z.array(openingBalanceLineInputSchema).max(MAX_OPENING_BALANCE_LINES),
  })
  .refine((b) => new Set(b.lines.map((l) => l.accountId)).size === b.lines.length, {
    message: 'duplicate_account',
    path: ['lines'],
  });
export type PutOpeningBalanceBody = z.infer<typeof putOpeningBalanceBodySchema>;
