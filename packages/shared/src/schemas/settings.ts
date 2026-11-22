import { z } from 'zod';
import {
  basisPointsSchema,
  crNumberSchema,
  nameSchema,
  nullableFormat,
  nullableText,
  phoneSchema,
  vatNumberSchema,
  versionSchema,
} from './common';
import { uploadUrlSchema } from './uploads';

/**
 * Tenant row as seen by clients (back-office settings and the sync pull).
 * Drops slug, status, sync_seq, change_seq, timestamps, deleted_at.
 */
export const tenantDtoSchema = z.object({
  id: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  vatNumber: z.string().nullable(),
  crNumber: z.string().nullable(),
  logoUrl: z.string().nullable(),
  receiptFooterAr: z.string().nullable(),
  receiptFooterEn: z.string().nullable(),
  timezone: z.string(),
  currency: z.string(),
  /** Order discounts above this (bp of the order gross) need a manager PIN. */
  discountApprovalBp: z.number().int(),
  version: z.number().int(),
});
export type TenantDto = z.infer<typeof tenantDtoSchema>;

/** Branch row (seller address for receipts and ZATCA Phase 2). */
export const branchDtoSchema = z.object({
  id: z.string(),
  code: z.string(),
  nameAr: z.string(),
  nameEn: z.string(),
  street: z.string().nullable(),
  buildingNo: z.string().nullable(),
  district: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  additionalNo: z.string().nullable(),
  phone: z.string().nullable(),
  // No branch CR (#153): one CR per business; receipts print TenantDto.crNumber on every branch.
  isActive: z.boolean(),
  version: z.number().int(),
});
export type BranchDto = z.infer<typeof branchDtoSchema>;

/** GET /settings and PATCH /settings response: the tenant + the resolved branch. */
export const settingsDtoSchema = z.object({
  tenant: tenantDtoSchema,
  branch: branchDtoSchema,
});
export type SettingsDto = z.infer<typeof settingsDtoSchema>;

/**
 * Tenant section of PATCH /settings. Omit a field to keep it; `null`/'' clears a nullable field.
 * vatNumber can be changed but not cleared (the receipt QR needs it). slug/timezone/currency are
 * not editable in the MVP.
 */
export const updateTenantSettingsSchema = z.object({
  version: versionSchema,
  nameAr: nameSchema.optional(),
  nameEn: nameSchema.optional(),
  vatNumber: vatNumberSchema.optional(),
  crNumber: nullableFormat(crNumberSchema).optional(),
  logoUrl: nullableFormat(uploadUrlSchema).optional(),
  receiptFooterAr: nullableText(300).optional(),
  receiptFooterEn: nullableText(300).optional(),
  discountApprovalBp: basisPointsSchema.optional(),
});
export type UpdateTenantSettings = z.infer<typeof updateTenantSettingsSchema>;

/**
 * Branch section of PATCH /settings. National-address formats (ZATCA Phase 2):
 * building number 4 digits, postal code 5 digits, additional number 4 digits.
 * `code` and `isActive` are not editable here.
 */
export const updateBranchSettingsSchema = z.object({
  version: versionSchema,
  nameAr: nameSchema.optional(),
  nameEn: nameSchema.optional(),
  street: nullableText(120).optional(),
  buildingNo: nullableFormat(
    z
      .string()
      .trim()
      .regex(/^\d{4}$/, 'Building number must be 4 digits'),
  ).optional(),
  district: nullableText(120).optional(),
  city: nullableText(120).optional(),
  postalCode: nullableFormat(
    z
      .string()
      .trim()
      .regex(/^\d{5}$/, 'Postal code must be 5 digits'),
  ).optional(),
  additionalNo: nullableFormat(
    z
      .string()
      .trim()
      .regex(/^\d{4}$/, 'Additional number must be 4 digits'),
  ).optional(),
  phone: nullableFormat(phoneSchema).optional(),
  // No crNumber (#153): the CR is edited in the tenant section only. An unknown key is stripped.
});
export type UpdateBranchSettings = z.infer<typeof updateBranchSettingsSchema>;

/**
 * PATCH /settings[?branchId=]. Each section carries the version of ITS row; both sections are
 * checked and applied atomically in one transaction with one change_seq. Any stale section →
 * 409 VERSION_CONFLICT { currentVersion, section } and nothing is written.
 */
export const updateSettingsBodySchema = z
  .object({
    tenant: updateTenantSettingsSchema.optional(),
    branch: updateBranchSettingsSchema.optional(),
  })
  .refine((b) => b.tenant !== undefined || b.branch !== undefined, {
    message: 'Nothing to update',
  });
export type UpdateSettingsBody = z.infer<typeof updateSettingsBodySchema>;
