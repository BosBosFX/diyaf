import { z } from 'zod';
import { ROLES } from '../constants';

export const roleSchema = z.enum(ROLES);

export const meSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  branchId: z.string().nullable(),
  role: roleSchema,
  nameAr: z.string(),
  nameEn: z.string(),
  email: z.string().nullable(),
  deviceId: z.string().nullable(),
  amr: z.enum(['pwd', 'pin']),
  tenant: z.object({ id: z.string(), nameAr: z.string(), nameEn: z.string() }),
});
export type Me = z.infer<typeof meSchema>;

export const tokenResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: meSchema,
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

export const loginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});
export type LoginBody = z.infer<typeof loginBodySchema>;

export const pinLoginBodySchema = z.object({
  userId: z.string().uuid(),
  pin: z.string().regex(/^\d{4,6}$/),
});
export type PinLoginBody = z.infer<typeof pinLoginBodySchema>;
