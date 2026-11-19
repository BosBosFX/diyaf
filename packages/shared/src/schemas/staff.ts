import { z } from 'zod';
import type { Role } from '../constants';
import { roleSchema } from './auth';
import {
  emailSchema,
  nameSchema,
  nullableFormat,
  passwordSchema,
  pinSchema,
  uuidSchema,
  versionSchema,
} from './common';

/*
 * Staff (users) for the back office. Full rules: ARCHITECTURE §3.3 "Staff rules".
 * `password` and `pin` are write-only (hashed server-side: bcryptjs cost 12 / 10); hashes and
 * passwords never appear in any back-office response.
 */

/** Back-office view of a user. No hashes. */
export const staffAdminDtoSchema = z.object({
  id: z.string(),
  /** null = all branches. */
  branchId: z.string().nullable(),
  nameAr: z.string(),
  nameEn: z.string(),
  email: z.string().nullable(),
  role: roleSchema,
  isActive: z.boolean(),
  hasPassword: z.boolean(),
  hasPin: z.boolean(),
  lastLoginAt: z.string().nullable(),
  version: z.number().int(),
});
export type StaffAdminDto = z.infer<typeof staffAdminDtoSchema>;

/** Sync-pull view of a user (for offline PIN login). Never email or passwordHash. */
export const staffDtoSchema = z.object({
  id: z.string(),
  branchId: z.string().nullable(),
  nameAr: z.string(),
  nameEn: z.string(),
  role: roleSchema,
  /** bcrypt hash (cost 10) or null when the user has no PIN. */
  pinHash: z.string().nullable(),
  isActive: z.boolean(),
  version: z.number().int(),
});
export type StaffDto = z.infer<typeof staffDtoSchema>;

/**
 * Credentials per role. `login` = the email + password pair (always both or neither).
 * - required: back-office login is mandatory      - optional: allowed (both or neither)
 * - forbidden: must not have email/password (cashier/kitchen never use the back office)
 */
export type CredentialRule = 'required' | 'optional' | 'forbidden';
export const STAFF_CREDENTIAL_RULES = {
  owner: { login: 'required', pin: 'optional' },
  admin: { login: 'required', pin: 'optional' },
  manager: { login: 'optional', pin: 'required' },
  cashier: { login: 'forbidden', pin: 'required' },
  kitchen: { login: 'forbidden', pin: 'required' },
} as const satisfies Record<Role, { login: CredentialRule; pin: 'required' | 'optional' }>;

/** Roles only an owner may grant, edit or delete. */
export const PRIVILEGED_ROLES = ['owner', 'admin'] as const satisfies readonly Role[];

export type StaffRuleIssue =
  | 'email_required'
  | 'password_required'
  | 'email_forbidden'
  | 'password_forbidden'
  | 'pin_required'
  | 'owner_branch_must_be_null';
export type StaffRuleIssueItem = {
  path: ['email' | 'password' | 'pin' | 'branchId'];
  message: StaffRuleIssue;
};

/**
 * Checks a user's (merged) state against STAFF_CREDENTIAL_RULES. Pure; used by the create schema
 * and by the server on the merged stored+patch state of PATCH /users/:id
 * (→ 400 VALIDATION_FAILED, details = the returned items).
 */
export function staffRuleIssues(s: {
  role: Role;
  branchId: string | null;
  hasEmail: boolean;
  hasPassword: boolean;
  hasPin: boolean;
}): StaffRuleIssueItem[] {
  const out: StaffRuleIssueItem[] = [];
  const rule = STAFF_CREDENTIAL_RULES[s.role];
  if (rule.login === 'required' || (rule.login === 'optional' && (s.hasEmail || s.hasPassword))) {
    if (!s.hasEmail) out.push({ path: ['email'], message: 'email_required' });
    if (!s.hasPassword) out.push({ path: ['password'], message: 'password_required' });
  } else if (rule.login === 'forbidden') {
    if (s.hasEmail) out.push({ path: ['email'], message: 'email_forbidden' });
    if (s.hasPassword) out.push({ path: ['password'], message: 'password_forbidden' });
  }
  if (rule.pin === 'required' && !s.hasPin) out.push({ path: ['pin'], message: 'pin_required' });
  if (s.role === 'owner' && s.branchId !== null)
    out.push({ path: ['branchId'], message: 'owner_branch_must_be_null' });
  return out;
}

/**
 * POST /users. `branchId` omitted → the actor's branchId (null for tenant-wide owner/admin).
 * Write-only fields: send only when setting them; never send ''.
 */
export const createUserBodySchema = z
  .object({
    id: uuidSchema.optional(),
    branchId: uuidSchema.nullable().optional(),
    nameAr: nameSchema,
    nameEn: nameSchema,
    role: roleSchema,
    email: nullableFormat(emailSchema).optional(),
    password: passwordSchema.optional(),
    pin: pinSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((b, ctx) => {
    const issues = staffRuleIssues({
      role: b.role,
      branchId: b.branchId ?? null,
      hasEmail: b.email !== undefined && b.email !== null,
      hasPassword: b.password !== undefined,
      hasPin: b.pin !== undefined,
    });
    for (const i of issues) ctx.addIssue({ code: 'custom', message: i.message, path: i.path });
  });
export type CreateUserBody = z.infer<typeof createUserBodySchema>;

/**
 * PATCH /users/:id. Omit = keep. `email: null` removes the login (and the password hash);
 * `pin: null` removes the PIN; `password` sets a new password. The server applies the role
 * rules to the merged state (a role change to cashier/kitchen clears email + password first).
 */
export const updateUserBodySchema = z
  .object({
    branchId: uuidSchema.nullable(),
    nameAr: nameSchema,
    nameEn: nameSchema,
    role: roleSchema,
    email: nullableFormat(emailSchema),
    password: passwordSchema,
    pin: pinSchema.nullable(),
    isActive: z.boolean(),
  })
  .partial()
  .extend({ version: versionSchema });
export type UpdateUserBody = z.infer<typeof updateUserBodySchema>;
