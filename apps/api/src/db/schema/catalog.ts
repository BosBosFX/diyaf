import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { bool, changeSeq, changeSeqIndex, inCheck, money, std } from './_common';
import { MODIFIER_SELECTIONS } from './_enums';

export const kitchenStations = pgTable(
  'kitchen_stations',
  {
    ...std(),
    changeSeq: changeSeq(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [changeSeqIndex('kitchen_stations', t)],
);

export const categories = pgTable(
  'categories',
  {
    ...std(),
    changeSeq: changeSeq(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    color: text(),
    imageUrl: text(),
    sortOrder: integer().notNull().default(0),
    isActive: bool(true),
  },
  (t) => [changeSeqIndex('categories', t)],
);

export const items = pgTable(
  'items',
  {
    ...std(),
    changeSeq: changeSeq(),
    categoryId: uuid()
      .notNull()
      .references(() => categories.id),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    descriptionAr: text(),
    descriptionEn: text(),
    price: money().notNull(),
    vatRateBp: integer().notNull().default(1500),
    imageUrl: text(),
    stationId: uuid().references(() => kitchenStations.id),
    sku: text(),
    sortOrder: integer().notNull().default(0),
    isActive: bool(true),
  },
  (t) => [
    check('items_price_check', sql`${t.price} >= 0`),
    index('items_tenant_category_idx').on(t.tenantId, t.categoryId),
    changeSeqIndex('items', t),
  ],
);

export const modifierGroups = pgTable(
  'modifier_groups',
  {
    ...std(),
    changeSeq: changeSeq(),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    selection: text().notNull(),
    minSelect: integer().notNull().default(0),
    maxSelect: integer().notNull().default(1),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [
    inCheck('modifier_groups_selection_check', t.selection, MODIFIER_SELECTIONS),
    check(
      'modifier_groups_select_check',
      sql`${t.maxSelect} >= ${t.minSelect} AND ${t.minSelect} >= 0`,
    ),
    changeSeqIndex('modifier_groups', t),
  ],
);

export const modifiers = pgTable(
  'modifiers',
  {
    ...std(),
    changeSeq: changeSeq(),
    groupId: uuid()
      .notNull()
      .references(() => modifierGroups.id),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    priceDelta: money().notNull().default(0),
    isDefault: bool(false),
    isActive: bool(true),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [
    check('modifiers_price_delta_check', sql`${t.priceDelta} >= 0`),
    index('modifiers_tenant_group_idx').on(t.tenantId, t.groupId),
    changeSeqIndex('modifiers', t),
  ],
);

export const itemModifierGroups = pgTable(
  'item_modifier_groups',
  {
    ...std(),
    changeSeq: changeSeq(),
    itemId: uuid()
      .notNull()
      .references(() => items.id),
    groupId: uuid()
      .notNull()
      .references(() => modifierGroups.id),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [
    uniqueIndex('item_modifier_groups_uq')
      .on(t.tenantId, t.itemId, t.groupId)
      .where(sql`${t.deletedAt} IS NULL`),
    changeSeqIndex('item_modifier_groups', t),
  ],
);
