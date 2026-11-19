import { z } from 'zod';
import { MODIFIER_SELECTIONS, type ModifierSelection } from '../constants';
import {
  bilingualNameShape,
  hexColorSchema,
  nullableFormat,
  nullableText,
  priceSchema,
  sortOrderSchema,
  uuidSchema,
  versionSchema,
} from './common';
import { uploadUrlSchema } from './uploads';

/*
 * Catalog contracts (ARCHITECTURE §3.3). Conventions for every resource:
 * - `XDto`            flat row, 1:1 with the table (minus tenant/timestamps/change_seq). Used by the
 *                     sync pull and as the base of the back-office DTO.
 * - `XAdminDto`       back-office response when it embeds children (items, modifier groups).
 * - `createXBodySchema` POST body; optional client `id` (UUIDv7). Omitted optional fields take the
 *                     DB default. No zod `.default()` in inputs (it would leak into PATCH).
 * - `updateXBodySchema` PATCH body; every field optional, `version` required. Omit = keep,
 *                     `null` (or '') = clear for nullable fields.
 * Immutable after create: ids, modifiers.groupId, areas/tables.branchId.
 */

export const modifierSelectionSchema = z.enum(MODIFIER_SELECTIONS);

const imageUrlInput = nullableFormat(uploadUrlSchema);

// ───────────────────────────── Kitchen stations ─────────────────────────────

export const stationDtoSchema = z.object({
  id: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  sortOrder: z.number().int(),
  version: z.number().int(),
});
export type StationDto = z.infer<typeof stationDtoSchema>;

const stationFields = {
  ...bilingualNameShape,
  sortOrder: sortOrderSchema,
};
export const createStationBodySchema = z.object({
  id: uuidSchema.optional(),
  ...bilingualNameShape,
  sortOrder: sortOrderSchema.optional(),
});
export type CreateStationBody = z.infer<typeof createStationBodySchema>;
export const updateStationBodySchema = z
  .object(stationFields)
  .partial()
  .extend({ version: versionSchema });
export type UpdateStationBody = z.infer<typeof updateStationBodySchema>;

// ───────────────────────────── Categories ─────────────────────────────

export const categoryDtoSchema = z.object({
  id: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  color: z.string().nullable(),
  imageUrl: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export type CategoryDto = z.infer<typeof categoryDtoSchema>;

const categoryFields = {
  ...bilingualNameShape,
  color: nullableFormat(hexColorSchema),
  imageUrl: imageUrlInput,
  sortOrder: sortOrderSchema,
  isActive: z.boolean(),
};
export const createCategoryBodySchema = z.object({
  id: uuidSchema.optional(),
  ...bilingualNameShape,
  color: categoryFields.color.optional(),
  imageUrl: categoryFields.imageUrl.optional(),
  sortOrder: sortOrderSchema.optional(),
  isActive: z.boolean().optional(),
});
export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;
export const updateCategoryBodySchema = z
  .object(categoryFields)
  .partial()
  .extend({ version: versionSchema });
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;

// ───────────────────────────── Item ↔ modifier group links ─────────────────────────────

/** Pull DTO for item_modifier_groups (one row per link). */
export const itemModifierGroupDtoSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  groupId: z.string(),
  sortOrder: z.number().int(),
  version: z.number().int(),
});
export type ItemModifierGroupDto = z.infer<typeof itemModifierGroupDtoSchema>;

/** Link as embedded in ItemAdminDto and sent in PUT /items/:id/modifier-groups. */
export const itemModifierGroupLinkSchema = z.object({
  groupId: uuidSchema,
  sortOrder: sortOrderSchema,
});
export type ItemModifierGroupLink = z.infer<typeof itemModifierGroupLinkSchema>;

export const MAX_GROUPS_PER_ITEM = 20;
/**
 * PUT /items/:id/modifier-groups: replaces the item's whole link set (last write wins, no version).
 * `groups: []` unlinks everything. groupIds must be unique.
 */
export const setItemModifierGroupsBodySchema = z.object({
  groups: z
    .array(itemModifierGroupLinkSchema)
    .max(MAX_GROUPS_PER_ITEM)
    .refine((gs) => new Set(gs.map((g) => g.groupId)).size === gs.length, {
      message: 'Duplicate groupId',
    }),
});
export type SetItemModifierGroupsBody = z.infer<typeof setItemModifierGroupsBodySchema>;

// ───────────────────────────── Items ─────────────────────────────

/** Pull DTO (flat). `price` is VAT-inclusive halalas; `vatRateBp` is read-only in M1 (DB default 1500). */
export const itemDtoSchema = z.object({
  id: z.string(),
  categoryId: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  descriptionAr: z.string().nullable(),
  descriptionEn: z.string().nullable(),
  price: z.number().int(),
  vatRateBp: z.number().int(),
  imageUrl: z.string().nullable(),
  stationId: z.string().nullable(),
  sku: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export type ItemDto = z.infer<typeof itemDtoSchema>;

/**
 * Back-office item: ItemDto + its live modifier-group links ordered by (sortOrder, groupId).
 * Link changes do NOT bump the item's version (links are their own rows).
 */
export const itemAdminDtoSchema = itemDtoSchema.extend({
  modifierGroups: z.array(itemModifierGroupLinkSchema),
});
export type ItemAdminDto = z.infer<typeof itemAdminDtoSchema>;

const itemFields = {
  categoryId: uuidSchema,
  ...bilingualNameShape,
  descriptionAr: nullableText(500),
  descriptionEn: nullableText(500),
  price: priceSchema,
  imageUrl: imageUrlInput,
  stationId: uuidSchema.nullable(),
  sku: nullableText(40),
  sortOrder: sortOrderSchema,
  isActive: z.boolean(),
};
export const createItemBodySchema = z.object({
  id: uuidSchema.optional(),
  categoryId: uuidSchema,
  ...bilingualNameShape,
  price: priceSchema,
  descriptionAr: itemFields.descriptionAr.optional(),
  descriptionEn: itemFields.descriptionEn.optional(),
  imageUrl: itemFields.imageUrl.optional(),
  stationId: itemFields.stationId.optional(),
  sku: itemFields.sku.optional(),
  sortOrder: sortOrderSchema.optional(),
  isActive: z.boolean().optional(),
});
export type CreateItemBody = z.infer<typeof createItemBodySchema>;
export const updateItemBodySchema = z
  .object(itemFields)
  .partial()
  .extend({ version: versionSchema });
export type UpdateItemBody = z.infer<typeof updateItemBodySchema>;

/** GET /items?categoryId= */
export const itemsQuerySchema = z.object({ categoryId: uuidSchema.optional() });
export type ItemsQuery = z.infer<typeof itemsQuerySchema>;

// ───────────────────────────── Modifiers ─────────────────────────────

/** `priceDelta` is VAT-inclusive halalas, ≥ 0. */
export const modifierDtoSchema = z.object({
  id: z.string(),
  groupId: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  priceDelta: z.number().int(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  version: z.number().int(),
});
export type ModifierDto = z.infer<typeof modifierDtoSchema>;

const modifierFields = {
  ...bilingualNameShape,
  priceDelta: priceSchema,
  isDefault: z.boolean(),
  isActive: z.boolean(),
  sortOrder: sortOrderSchema,
};
/** POST /modifier-groups/:id/modifiers (groupId comes from the path). */
export const createModifierBodySchema = z.object({
  id: uuidSchema.optional(),
  ...bilingualNameShape,
  priceDelta: priceSchema.optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  sortOrder: sortOrderSchema.optional(),
});
export type CreateModifierBody = z.infer<typeof createModifierBodySchema>;
/** PATCH /modifiers/:id. A modifier cannot move to another group. */
export const updateModifierBodySchema = z
  .object(modifierFields)
  .partial()
  .extend({ version: versionSchema });
export type UpdateModifierBody = z.infer<typeof updateModifierBodySchema>;

// ───────────────────────────── Modifier groups ─────────────────────────────

export const MAX_MODIFIER_SELECT = 50;

/** Pull DTO (flat). */
export const modifierGroupDtoSchema = z.object({
  id: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  selection: modifierSelectionSchema,
  minSelect: z.number().int(),
  maxSelect: z.number().int(),
  sortOrder: z.number().int(),
  version: z.number().int(),
});
export type ModifierGroupDto = z.infer<typeof modifierGroupDtoSchema>;

/**
 * Back-office group: + its live modifiers (incl. inactive) ordered by (sortOrder, id), and the
 * number of live items linked to it (shown in the delete confirmation).
 */
export const modifierGroupAdminDtoSchema = modifierGroupDtoSchema.extend({
  modifiers: z.array(modifierDtoSchema),
  itemCount: z.number().int(),
});
export type ModifierGroupAdminDto = z.infer<typeof modifierGroupAdminDtoSchema>;

/**
 * Cross-field rule for a group's selection settings. Returns an issue code or null.
 * - minSelect ≤ maxSelect, maxSelect ≥ 1
 * - single ⇒ maxSelect = 1 (so minSelect is 0 = optional or 1 = required)
 * Used by the create schema, and by the server on the merged (stored + patch) state of a PATCH
 * → 400 VALIDATION_FAILED, details [{ path: ['maxSelect'], message: <code> }].
 */
export type ModifierGroupSelectionIssue = 'max_lt_1' | 'min_gt_max' | 'single_max_must_be_1';
export function modifierGroupSelectionIssue(g: {
  selection: ModifierSelection;
  minSelect: number;
  maxSelect: number;
}): ModifierGroupSelectionIssue | null {
  if (g.maxSelect < 1) return 'max_lt_1';
  if (g.minSelect > g.maxSelect) return 'min_gt_max';
  if (g.selection === 'single' && g.maxSelect !== 1) return 'single_max_must_be_1';
  return null;
}

const selectCount = z.number().int().min(0).max(MAX_MODIFIER_SELECT);
const modifierGroupFields = {
  ...bilingualNameShape,
  selection: modifierSelectionSchema,
  minSelect: selectCount,
  maxSelect: selectCount,
  sortOrder: sortOrderSchema,
};
/** POST /modifier-groups. selection/minSelect/maxSelect are required (explicit beats DB defaults). */
export const createModifierGroupBodySchema = z
  .object({
    id: uuidSchema.optional(),
    ...bilingualNameShape,
    selection: modifierSelectionSchema,
    minSelect: selectCount,
    maxSelect: selectCount,
    sortOrder: sortOrderSchema.optional(),
  })
  .superRefine((g, ctx) => {
    const issue = modifierGroupSelectionIssue(g);
    if (issue) ctx.addIssue({ code: 'custom', message: issue, path: ['maxSelect'] });
  });
export type CreateModifierGroupBody = z.infer<typeof createModifierGroupBodySchema>;
/** PATCH /modifier-groups/:id. Server re-checks modifierGroupSelectionIssue on the merged row. */
export const updateModifierGroupBodySchema = z
  .object(modifierGroupFields)
  .partial()
  .extend({ version: versionSchema });
export type UpdateModifierGroupBody = z.infer<typeof updateModifierGroupBodySchema>;
