import { z } from 'zod';
import { ROLES } from '../constants';
import { emailSchema, passwordSchema, pinSchema, uuidSchema } from './common';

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
  /**
   * M14 (#165): true while the user signs in with a console-issued temporary password. The JWT
   * then carries `pwc: true` and every route except GET /auth/me, POST /auth/change-password,
   * /auth/refresh and /auth/logout answers 403 FORBIDDEN { reason: 'password_change_required' }.
   * Optional so stored snapshots from before M14 still parse (absent = false).
   */
  mustChangePassword: z.boolean().optional(),
});
export type Me = z.infer<typeof meSchema>;

export const tokenResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: meSchema,
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

/** `email` is trimmed + lower-cased before validation (emailSchema); the route can use it as-is. */
export const loginBodySchema = z.object({
  email: emailSchema,
  password: z.string().min(8),
});
export type LoginBody = z.infer<typeof loginBodySchema>;

export const pinLoginBodySchema = z.object({
  userId: uuidSchema,
  pin: pinSchema,
});
export type PinLoginBody = z.infer<typeof pinLoginBodySchema>;

/**
 * POST /auth/change-password (M14, #165): user JWT with amr 'pwd' (a `pwc` token is allowed; a PIN
 * JWT → 403). Verifies `currentPassword` (wrong → 401 INVALID_CREDENTIALS), stores the new bcrypt
 * hash, clears must_change_password and temp_password_expires_at, revokes every refresh family of
 * the user, then answers like /auth/login: 200 TokenResponse + a new `diyaf_rt` cookie.
 * A temporary password past temp_password_expires_at fails login with 401 INVALID_CREDENTIALS
 * (`details.reason = 'temp_password_expired'`, only after the password itself matched).
 */
export const changePasswordBodySchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema })
  .refine((b) => b.currentPassword !== b.newPassword, {
    message: 'same_password',
    path: ['newPassword'],
  });
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;
