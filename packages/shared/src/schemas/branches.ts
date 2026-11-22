import { z } from 'zod';
import { uuidSchema, versionSchema } from './common';
import { categoryDtoSchema, itemDtoSchema } from './catalog';
import { branchDtoSchema, updateBranchSettingsSchema } from './settings';

/*
 * M13 multi-branch contract (ARCHITECTURE §19, decisions #144–#152).
 *
 * Branch scope is taken ONLY from the JWT (`bid`): a branch-bound user (users.branch_id set) sees
 * and edits only that branch; a tenant-wide user (branch_id null; the owner always) sees every
 * branch. Roles are unchanged (#107, #110): the role guard runs first, then the branch scope.
 * Explicit branch ids in a query/body naming another branch → 403 FORBIDDEN { reason:
 * 'branch_scope' } (checked before existence); a row addressed by id that belongs to another
 * branch → 404 NOT_FOUND (#145). Tenant-level writes by a branch-bound user → 403 { reason:
 * 'tenant_scope' } (#144).
 */

// ───────────────────────────── branches CRUD ─────────────────────────────

/** Server-assigned branch codes: 'B01', 'B02', … next free per tenant, never reused (#149). */
export const BRANCH_CODE_PREFIX = 'B';

/**
 * Back-office branch row (GET /branches, GET/POST/PATCH /branches/:id). Same fields as the pulled
 * BranchDto (#153: no branch CR; the CR is the tenant's). Kept as its own name so the back office
 * can grow admin-only fields later without touching the pull DTO.
 */
export const branchAdminDtoSchema = branchDtoSchema;
export type BranchAdminDto = z.infer<typeof branchAdminDtoSchema>;

/** GET /branches → live branches (active and inactive) ordered by code. Branch-bound: its own only. */
export const branchesListSchema = z.object({ items: z.array(branchAdminDtoSchema) });
export type BranchesList = z.infer<typeof branchesListSchema>;

/**
 * Editable branch fields: the same rules as the branch section of PATCH /settings (names 1..80,
 * buildingNo 4 digits, postalCode 5 digits, additionalNo 4 digits, phone; '' / null clears a
 * nullable field). No crNumber (#153): an unknown key is stripped, not rejected.
 */
const branchFieldsSchema = updateBranchSettingsSchema.omit({ version: true });

/**
 * POST /branches (tenant-wide owner|admin only; a branch-bound actor → 403 tenant_scope).
 * `code` is assigned by the server; a new branch is active. Optional client `id` (else newId()).
 * nameAr/nameEn required. Omitted optional fields are null.
 */
export const createBranchBodySchema = branchFieldsSchema
  .required({ nameAr: true, nameEn: true })
  .extend({ id: uuidSchema.optional() });
export type CreateBranchBody = z.infer<typeof createBranchBodySchema>;

/**
 * PATCH /branches/:id. `version` required (409 VERSION_CONFLICT { currentVersion } on mismatch).
 * `isActive` may be sent only by a tenant-wide actor (a branch-bound admin → 403 tenant_scope).
 * Deactivation rules (#149): the last active branch → 409 CONFLICT { reason: 'last_branch' };
 * live non-revoked devices or open shifts in the branch → 409 CONFLICT has_dependants
 * { dependants: { devices, shifts } }.
 */
export const updateBranchBodySchema = branchFieldsSchema.extend({
  version: versionSchema,
  isActive: z.boolean().optional(),
});
export type UpdateBranchBody = z.infer<typeof updateBranchBodySchema>;

/**
 * VALIDATION_FAILED issue message when a write targets an inactive branch (POST /devices,
 * POST /users, POST /areas, POST /expenses with an explicit branchId): path ['branchId'].
 */
export const BRANCH_INACTIVE_ISSUE = 'branch_inactive';

// ───────────────────────────── menu availability ─────────────────────────────

/**
 * GET /menu-availability?branchId= and the PUT response (owner|admin; branch via resolveBranchId:
 * branch-bound → own, another → 403 branch_scope; tenant-wide → ?branchId= or the default branch).
 * Lists only LIVE targets (live items/categories) whose override says unavailable. Anything not
 * listed is available in that branch. Sorted ascending by id.
 */
export const branchAvailabilitySchema = z.object({
  branchId: uuidSchema,
  unavailableCategoryIds: z.array(uuidSchema),
  unavailableItemIds: z.array(uuidSchema),
});
export type BranchAvailability = z.infer<typeof branchAvailabilitySchema>;

/** Exactly one of itemId / categoryId. */
export const availabilityChangeSchema = z
  .object({
    itemId: uuidSchema.optional(),
    categoryId: uuidSchema.optional(),
    isAvailable: z.boolean(),
  })
  .refine((c) => (c.itemId === undefined) !== (c.categoryId === undefined), {
    message: 'exactly_one_target',
    path: ['itemId'],
  });
export type AvailabilityChange = z.infer<typeof availabilityChangeSchema>;

export const MAX_AVAILABILITY_CHANGES = 200;

/**
 * PUT /menu-availability?branchId=. Last write wins, no version (like PUT /items/:id/modifier-groups).
 * One transaction, one change_seq: upsert each override row (insert only when isAvailable = false
 * and no live row exists; else update is_available, version + 1); stamp change_seq on the override
 * row AND on its target item/category row (no version bump on the target) so every device re-pulls
 * the target. Unknown / other-tenant / deleted target → 404. Duplicate targets in one body → 400.
 * Response: the branch's full BranchAvailability.
 */
export const setAvailabilityBodySchema = z
  .object({ changes: z.array(availabilityChangeSchema).min(1).max(MAX_AVAILABILITY_CHANGES) })
  .refine(
    (b) => {
      const keys = b.changes.map((c) => (c.itemId ? `i:${c.itemId}` : `c:${c.categoryId}`));
      return new Set(keys).size === keys.length;
    },
    { message: 'duplicate_target', path: ['changes'] },
  );
export type SetAvailabilityBody = z.infer<typeof setAvailabilityBodySchema>;

// ───────────────────────────── pull (device branch) ─────────────────────────────

/**
 * Pulled category / item rows carry the device branch's availability (#147). Computed at pull time:
 * false iff a live menu_availability row (device branch, this target) has is_available = false.
 * Optional for compatibility (rows stored before M13 lack it): treat `undefined` as available.
 * The POS hides a category whose flag is false, and an item whose own flag or whose category's
 * flag is false (shared `isItemSellable`). Availability is a display filter only: push never
 * rejects an order line for an unavailable item.
 */
export const pullCategoryDtoSchema = categoryDtoSchema.extend({
  availableInBranch: z.boolean().optional(),
});
export type PullCategoryDto = z.infer<typeof pullCategoryDtoSchema>;

export const pullItemDtoSchema = itemDtoSchema.extend({
  availableInBranch: z.boolean().optional(),
});
export type PullItemDto = z.infer<typeof pullItemDtoSchema>;

// ───────────────────────────── list filters ─────────────────────────────

/**
 * `?branchId=` on back-office lists that can show ALL branches (#146): GET /devices, /users,
 * /orders, /invoices, /shifts, /expenses, /reports/*, /dashboard/summary. Tenant-wide actor: absent →
 * all branches, given → that branch (assertOwned → 404). Branch-bound actor: absent/equal → own,
 * another → 403 branch_scope.
 */
export const branchFilterQuerySchema = z.object({ branchId: uuidSchema.optional() });
export type BranchFilterQuery = z.infer<typeof branchFilterQuerySchema>;
