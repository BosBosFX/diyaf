import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { bool, branchId, inCheck, money, std } from './_common';
import { ACCOUNT_TYPES, JOURNAL_SOURCE_TYPES, PAID_FROM } from './_enums';
import { users } from './tenancy';

export const accounts = pgTable(
  'accounts',
  {
    ...std(),
    code: text().notNull(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    type: text().notNull(),
    parentId: uuid().references((): AnyPgColumn => accounts.id),
    isPostable: bool(true),
    systemKey: text(),
    isActive: bool(true),
  },
  (t) => [
    inCheck('accounts_type_check', t.type, ACCOUNT_TYPES),
    uniqueIndex('accounts_tenant_code_uq').on(t.tenantId, t.code),
    uniqueIndex('accounts_tenant_system_key_uq')
      .on(t.tenantId, t.systemKey)
      .where(sql`${t.systemKey} IS NOT NULL`),
  ],
);

export const journalEntries = pgTable(
  'journal_entries',
  {
    ...std(),
    branchId: branchId(),
    entryDate: date({ mode: 'string' }).notNull(),
    sourceType: text().notNull(),
    sourceId: uuid().notNull(),
    memo: text(),
    total: money().notNull(),
    reversesEntryId: uuid().references((): AnyPgColumn => journalEntries.id),
  },
  (t) => [
    inCheck('journal_entries_source_type_check', t.sourceType, JOURNAL_SOURCE_TYPES),
    uniqueIndex('journal_entries_source_uq').on(t.tenantId, t.sourceType, t.sourceId),
    index('journal_entries_tenant_date_idx').on(t.tenantId, t.entryDate),
  ],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    ...std(),
    entryId: uuid()
      .notNull()
      .references(() => journalEntries.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    debit: money().notNull().default(0),
    credit: money().notNull().default(0),
    memo: text(),
  },
  (t) => [
    check(
      'journal_lines_amount_check',
      sql`${t.debit} >= 0 AND ${t.credit} >= 0 AND (${t.debit} = 0) <> (${t.credit} = 0)`,
    ),
    uniqueIndex('journal_lines_entry_line_uq').on(t.entryId, t.lineNo),
    index('journal_lines_tenant_account_idx').on(t.tenantId, t.accountId),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    ...std(),
    branchId: branchId(),
    expenseDate: date({ mode: 'string' }).notNull(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    description: text().notNull(),
    total: money().notNull(),
    vatAmount: money().notNull().default(0),
    netAmount: money().notNull(),
    paidFrom: text().notNull(),
    supplierName: text(),
    supplierVatNumber: text(),
    reference: text(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    /** M4.0: who soft-deleted it (DELETE /expenses/:id); set iff deleted_at is set. */
    deletedBy: uuid().references(() => users.id),
  },
  (t) => [
    inCheck('expenses_paid_from_check', t.paidFrom, PAID_FROM),
    check('expenses_deleted_by_check', sql`(${t.deletedAt} IS NULL) = (${t.deletedBy} IS NULL)`),
    check(
      'expenses_total_check',
      sql`${t.total} > 0 AND ${t.total} = ${t.netAmount} + ${t.vatAmount}`,
    ),
    index('expenses_tenant_date_idx').on(t.tenantId, t.expenseDate),
  ],
);
