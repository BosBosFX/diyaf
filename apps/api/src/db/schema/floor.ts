import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { bool, branchId, changeSeq, changeSeqIndex, std } from './_common';

export const areas = pgTable(
  'areas',
  {
    ...std(),
    changeSeq: changeSeq(),
    branchId: branchId(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [changeSeqIndex('areas', t)],
);

export const tables = pgTable(
  'tables',
  {
    ...std(),
    changeSeq: changeSeq(),
    branchId: branchId(),
    areaId: uuid()
      .notNull()
      .references(() => areas.id),
    name: text().notNull(),
    capacity: integer().notNull().default(4),
    sortOrder: integer().notNull().default(0),
    isActive: bool(true),
  },
  (t) => [
    check('tables_capacity_check', sql`${t.capacity} > 0`),
    uniqueIndex('tables_tenant_branch_name_uq')
      .on(t.tenantId, t.branchId, t.name)
      .where(sql`${t.deletedAt} IS NULL`),
    changeSeqIndex('tables', t),
  ],
);
