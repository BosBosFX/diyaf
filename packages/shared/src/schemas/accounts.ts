import { z } from 'zod';
import { ACCOUNT_TYPES } from '../constants';
import { listSchema, uuidSchema } from './common';

/*
 * Chart of accounts READ API (M4.0). ARCHITECTURE §13.4.
 * GET /accounts — user JWT, amr=pwd, owner|admin|manager (REPORT_ROLES). Tenant-level (no branch).
 * Unpaginated `{ items }`, live rows (active and inactive), ORDER BY code ASC.
 * No CoA editing in the MVP (seeded per tenant, §13.1).
 */

export const accountTypeSchema = z.enum(ACCOUNT_TYPES);

/** Query-string boolean: 'true' | 'false' (anything else → 400). */
const queryBool = z.enum(['true', 'false']).transform((v) => v === 'true');

/** GET /accounts?type=&postable=&expenseCategory= (all filters optional, combined with AND). */
export const accountsQuerySchema = z.object({
  type: accountTypeSchema.optional(),
  postable: queryBool.optional(),
  /** true → only isExpenseCategory accounts (the expense form's category list); false → the rest. */
  expenseCategory: queryBool.optional(),
});
export type AccountsQuery = z.infer<typeof accountsQuerySchema>;

export const accountDtoSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  type: accountTypeSchema,
  parentId: uuidSchema.nullable(),
  isPostable: z.boolean(),
  /** shared ACCOUNT_KEYS value for seeded accounts; null for accounts added later. */
  systemKey: z.string().nullable(),
  isActive: z.boolean(),
  /** shared isExpenseCategory(row). */
  isExpenseCategory: z.boolean(),
});
export type AccountDto = z.infer<typeof accountDtoSchema>;
export const accountsListSchema = listSchema(accountDtoSchema);
export type AccountsList = z.infer<typeof accountsListSchema>;

/** Account reference embedded in other DTOs (expenses, journal lines, report rows). */
export const accountRefSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
});
export type AccountRefDto = z.infer<typeof accountRefSchema>;
