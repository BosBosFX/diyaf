import { z } from 'zod';
import { DEVICE_TYPES } from '../constants';
import { roleSchema } from './auth';

export const deviceTypeSchema = z.enum(DEVICE_TYPES);

export const deviceDtoSchema = z.object({
  id: z.string(),
  branchId: z.string(),
  code: z.string(),
  name: z.string(),
  type: deviceTypeSchema,
  stationId: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  version: z.number().int(),
});
export type DeviceDto = z.infer<typeof deviceDtoSchema>;

export const invoiceChainSchema = z.object({ lastCounter: z.number().int(), lastHash: z.string() });

export const createDeviceBodySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(60),
  type: deviceTypeSchema,
  branchId: z.string().uuid().optional(),
  stationId: z.string().uuid().nullable().optional(),
});
export type CreateDeviceBody = z.infer<typeof createDeviceBodySchema>;

export const createDeviceResponseSchema = z.object({
  device: deviceDtoSchema,
  deviceToken: z.string(),
  invoiceChain: invoiceChainSchema,
});

export const deviceMeResponseSchema = z.object({
  device: deviceDtoSchema,
  tenant: z.object({
    id: z.string(),
    nameAr: z.string(),
    nameEn: z.string(),
    vatNumber: z.string().nullable(),
  }),
  branch: z.object({ id: z.string(), code: z.string(), nameAr: z.string(), nameEn: z.string() }),
  invoiceChain: invoiceChainSchema,
});

export const deviceStaffResponseSchema = z.object({
  items: z.array(
    z.object({ id: z.string(), nameAr: z.string(), nameEn: z.string(), role: roleSchema }),
  ),
});
