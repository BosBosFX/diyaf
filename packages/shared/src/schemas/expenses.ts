import { z } from 'zod';
import { PAID_FROM } from '../constants';
import { accountRefSchema } from './accounts';
import {
  calendarDateSchema,
  halalasSchema,
  isoDateTimeSchema,
  nullableFormat,
  nullableText,
  pageSchema,
  paginationQuerySchema,
  uuidSchema,
  vatNumberSchema,
} from './common';
import { reportUserSchema } from './shift-report';

/*
 * Expenses API (M4.0). ARCHITECTURE §13.4.
 * Auth: user JWT, amr=pwd, owner|admin|manager (REPORT_ROLES). Branch-scoped, server-created,
 * online-only. Branch via resolveBranchId (a branch-bound actor is locked to their branch).
 * No PATCH: a wrong expense is deleted (soft delete + reversal entry) and re-entered (decision #102).
 */

/** 1,000,000.00 SAR per expense (catches typos). */
export const MAX_EXPENSE_TOTAL = 100_000_000;
export const EXPENSE_DESCRIPTION_MAX = 200;
export const SUPPLIER_NAME_MAX = 120;
export const EXPENSE_REFERENCE_MAX = 60;

export const paidFromSchema = z.enum(PAID_FROM);

/**
 * POST /expenses body. The server computes vatAmount/netAmount with shared
 * computeExpenseAmounts(total, vatIncluded) and ignores any client VAT (unknown keys are stripped).
 * Server checks (400 VALIDATION_FAILED, issue path → message):
 *  - ['accountId'] 'not_expense_category' (exists in the tenant but !isExpenseCategory; a foreign or
 *    missing id is 404 NOT_FOUND like every assertOwned)
 *  - ['expenseDate'] 'future_date' (after today's business date in the tenant timezone)
 * No zod .default() (decision #40): optional nullable fields omitted → null.
 */
export const createExpenseBodySchema = z.object({
  /** Optional client UUIDv7 (else server newId()); an existing id → 409 CONFLICT id_exists. */
  id: uuidSchema.optional(),
  /** Tenant-wide actor: optional (default branch); branch-bound actor: absent or own (else 403 branch_scope). */
  branchId: uuidSchema.optional(),
  expenseDate: calendarDateSchema,
  /** An expense-category account (GET /accounts?expenseCategory=true). */
  accountId: uuidSchema,
  description: z.string().trim().min(1).max(EXPENSE_DESCRIPTION_MAX),
  /** Receipt total INCLUDING VAT, halalas. */
  total: halalasSchema.min(1).max(MAX_EXPENSE_TOTAL),
  /** "Includes 15 % VAT": true → input VAT extracted from total; false → no input VAT. */
  vatIncluded: z.boolean(),
  paidFrom: paidFromSchema,
  supplierName: nullableText(SUPPLIER_NAME_MAX).optional(),
  supplierVatNumber: nullableFormat(vatNumberSchema).optional(),
  reference: nullableText(EXPENSE_REFERENCE_MAX).optional(),
});
export type CreateExpenseBody = z.input<typeof createExpenseBodySchema>;
export type CreateExpenseInput = z.output<typeof createExpenseBodySchema>;

export const expenseDtoSchema = z
  .object({
    id: uuidSchema,
    branchId: uuidSchema,
    expenseDate: calendarDateSchema,
    accountId: uuidSchema,
    account: accountRefSchema,
    description: z.string(),
    /** VAT-inclusive receipt total. */
    total: halalasSchema,
    vatAmount: halalasSchema,
    netAmount: halalasSchema,
    /** vatAmount > 0. */
    vatIncluded: z.boolean(),
    paidFrom: paidFromSchema,
    supplierName: z.string().nullable(),
    supplierVatNumber: z.string().nullable(),
    reference: z.string().nullable(),
    createdBy: reportUserSchema,
    createdAt: isoDateTimeSchema,
    /** The 'expense' journal entry (null only if posting was skipped, which should not happen). */
    journalEntryId: uuidSchema.nullable(),
    version: z.number().int().min(1),
  })
  .superRefine((e, ctx) => {
    if (e.total !== e.netAmount + e.vatAmount)
      ctx.addIssue({ code: 'custom', path: ['total'], message: 'total_ne_net_plus_vat' });
    if (e.vatIncluded !== e.vatAmount > 0)
      ctx.addIssue({ code: 'custom', path: ['vatIncluded'], message: 'vat_included_mismatch' });
  });
export type ExpenseDto = z.infer<typeof expenseDtoSchema>;

/**
 * GET /expenses?branchId=&from=&to=&accountId=&paidFrom=&limit=&cursor=
 * Live rows only. Branch: tenant-wide actor → all branches unless branchId; branch-bound → own
 * (another branchId → 403 branch_scope). from/to filter expense_date inclusively. Keyset id DESC,
 * cursor 'v1:<last id>' (bad cursor → 400).
 */
export const expensesQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  accountId: uuidSchema.optional(),
  paidFrom: paidFromSchema.optional(),
});
export type ExpensesQuery = z.infer<typeof expensesQuerySchema>;

/** Page + totals over the WHOLE filter (not just this page). */
export const expensesPageSchema = pageSchema(expenseDtoSchema).extend({
  summary: z.object({
    count: z.number().int().nonnegative(),
    total: halalasSchema,
    vatAmount: halalasSchema,
    netAmount: halalasSchema,
  }),
});
export type ExpensesPage = z.infer<typeof expensesPageSchema>;
