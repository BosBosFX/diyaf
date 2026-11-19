import { z } from 'zod';
import { bilingualNameShape, sortOrderSchema, uuidSchema, versionSchema } from './common';

/*
 * Floor plan (branch-scoped). Branch resolution for owner/admin with branchId = null is described in
 * ARCHITECTURE §3.3 ("Branch resolution"). branchId is immutable after create.
 */

// ───────────────────────────── Areas ─────────────────────────────

export const areaDtoSchema = z.object({
  id: z.string(),
  branchId: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  sortOrder: z.number().int(),
  version: z.number().int(),
});
export type AreaDto = z.infer<typeof areaDtoSchema>;

/** POST /areas. `branchId` omitted → resolved branch (§3.3). */
export const createAreaBodySchema = z.object({
  id: uuidSchema.optional(),
  branchId: uuidSchema.optional(),
  ...bilingualNameShape,
  sortOrder: sortOrderSchema.optional(),
});
export type CreateAreaBody = z.infer<typeof createAreaBodySchema>;
export const updateAreaBodySchema = z
  .object({ ...bilingualNameShape, sortOrder: sortOrderSchema })
  .partial()
  .extend({ version: versionSchema });
export type UpdateAreaBody = z.infer<typeof updateAreaBodySchema>;

/** GET /areas?branchId= */
export const areasQuerySchema = z.object({ branchId: uuidSchema.optional() });
export type AreasQuery = z.infer<typeof areasQuerySchema>;

// ───────────────────────────── Tables ─────────────────────────────

export const MAX_TABLE_CAPACITY = 100;
/** Table label shown on the POS grid and receipts, e.g. 'T5' or '12'. Unique per branch (live). */
export const tableNameSchema = z.string().trim().min(1).max(20);
const capacitySchema = z.number().int().min(1).max(MAX_TABLE_CAPACITY);

export const tableDtoSchema = z.object({
  id: z.string(),
  branchId: z.string(),
  areaId: z.string(),
  name: z.string(),
  capacity: z.number().int(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export type TableDto = z.infer<typeof tableDtoSchema>;

/** POST /tables. The table's branchId is taken from its area (no branchId in the body). */
export const createTableBodySchema = z.object({
  id: uuidSchema.optional(),
  areaId: uuidSchema,
  name: tableNameSchema,
  capacity: capacitySchema.optional(),
  sortOrder: sortOrderSchema.optional(),
  isActive: z.boolean().optional(),
});
export type CreateTableBody = z.infer<typeof createTableBodySchema>;
/** PATCH /tables/:id. A new areaId must be in the table's branch (else 400 VALIDATION_FAILED). */
export const updateTableBodySchema = z
  .object({
    areaId: uuidSchema,
    name: tableNameSchema,
    capacity: capacitySchema,
    sortOrder: sortOrderSchema,
    isActive: z.boolean(),
  })
  .partial()
  .extend({ version: versionSchema });
export type UpdateTableBody = z.infer<typeof updateTableBodySchema>;

/** GET /tables?branchId=&areaId= */
export const tablesQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  areaId: uuidSchema.optional(),
});
export type TablesQuery = z.infer<typeof tablesQuerySchema>;
