import { z } from 'zod';
import {
  categoryDtoSchema,
  itemDtoSchema,
  itemModifierGroupDtoSchema,
  modifierDtoSchema,
  modifierGroupDtoSchema,
  stationDtoSchema,
} from './catalog';
import { deviceDtoSchema } from './devices';
import { areaDtoSchema, tableDtoSchema } from './floor';
import { branchDtoSchema, tenantDtoSchema } from './settings';
import { staffDtoSchema } from './staff';

// ═════════════════════════════ Pull (M1.3) — ARCHITECTURE §5.1/§5.2 ═════════════════════════════

/** Cursor format 'v1:<seq>'. Opaque to clients: store it, send it back, never parse it. */
export const PULL_CURSOR_PREFIX = 'v1:';

/** GET /sync/pull?cursor= (device token). */
export const pullQuerySchema = z.object({ cursor: z.string().max(64).optional() });
export type PullQuery = z.infer<typeof pullQuerySchema>;

/** Entity keys of a pull, in the order the client should apply them. Dexie REF stores use these names. */
export const PULL_ENTITY_KEYS = [
  'tenant',
  'branches',
  'devices',
  'users',
  'stations',
  'categories',
  'items',
  'modifierGroups',
  'modifiers',
  'itemModifierGroups',
  'areas',
  'tables',
] as const;
export type PullEntityKey = (typeof PULL_ENTITY_KEYS)[number];

/** Live rows (deleted_at IS NULL) changed since the cursor, incl. inactive ones (isActive=false). */
export const pullEntitiesSchema = z.object({
  /** 0 or 1 row. */
  tenant: z.array(tenantDtoSchema).max(1),
  /** The device's branch only. */
  branches: z.array(branchDtoSchema),
  /** The device's own row only. */
  devices: z.array(deviceDtoSchema),
  /** branchId null or = device branch. Clients show PIN tiles for isActive && pinHash !== null. */
  users: z.array(staffDtoSchema),
  stations: z.array(stationDtoSchema),
  categories: z.array(categoryDtoSchema),
  items: z.array(itemDtoSchema),
  modifierGroups: z.array(modifierGroupDtoSchema),
  modifiers: z.array(modifierDtoSchema),
  itemModifierGroups: z.array(itemModifierGroupDtoSchema),
  /** Device branch only. */
  areas: z.array(areaDtoSchema),
  /** Device branch only. */
  tables: z.array(tableDtoSchema),
});
export type PullEntities = z.infer<typeof pullEntitiesSchema>;

const ids = z.array(z.string()).optional();
/**
 * Ids to delete locally. A key may be omitted when empty. Always empty when `reset` is true.
 * users also lists users changed since the cursor whose branchId moved to another branch.
 */
export const pullTombstonesSchema = z.object({
  tenant: ids,
  branches: ids,
  devices: ids,
  users: ids,
  stations: ids,
  categories: ids,
  items: ids,
  modifierGroups: ids,
  modifiers: ids,
  itemModifierGroups: ids,
  areas: ids,
  tables: ids,
});
export type PullTombstones = z.infer<typeof pullTombstonesSchema>;

export const pullResponseSchema = z.object({
  /** 'v1:<upTo>'. Store it only after the local Dexie transaction commits. */
  cursor: z.string(),
  /** true → clear every REF store, then apply `entities` (a full snapshot). */
  reset: z.boolean(),
  serverTime: z.string(),
  entities: pullEntitiesSchema,
  tombstones: pullTombstonesSchema,
});
export type PullResponse = z.infer<typeof pullResponseSchema>;

// ═════════════════════════════ Push (M2.3) — placeholder ═════════════════════════════
// Designed in M2.3 by `offline-sync-engineer` following ARCHITECTURE §5.3:
//   syncOpSchema (discriminated by entity + action), pushRequestSchema, opResultSchema,
//   pushResponseSchema, and the per-op payload schemas (shift.open/close, cash_movement.create,
//   order.upsert/settle/refund). Do not add push types elsewhere.
