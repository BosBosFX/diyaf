import type { TFunction } from 'i18next';
import type { z } from 'zod';

/**
 * Maps zod issues to translated, per-field messages. Shared schemas carry English text, so the
 * UI picks its own wording by field name.
 */
const FIELD_KEYS: Record<string, string> = {
  vatNumber: 'validation.vat',
  crNumber: 'validation.cr',
  pin: 'validation.pin',
  password: 'validation.password',
  email: 'validation.email',
  buildingNo: 'validation.digits4',
  additionalNo: 'validation.digits4',
  postalCode: 'validation.digits5',
  phone: 'validation.phone',
  color: 'validation.color',
  price: 'validation.price',
  priceDelta: 'validation.price',
  logoUrl: 'validation.image',
  imageUrl: 'validation.image',
  discountApprovalBp: 'validation.percent',
  capacity: 'validation.capacity',
  maxSelect: 'validation.maxSelect',
  branchId: 'validation.branch',
};

const SELECTION_ISSUES = new Set(['max_lt_1', 'min_gt_max', 'single_max_must_be_1']);
const STAFF_ISSUES = new Set([
  'email_required',
  'password_required',
  'email_forbidden',
  'password_forbidden',
  'pin_required',
  'owner_branch_must_be_null',
]);

export function fieldErrors(
  t: TFunction,
  issues: readonly z.core.$ZodIssue[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const field = String(issue.path[0] ?? '_');
    if (out[field]) continue;
    const msg = issue.message;
    if (SELECTION_ISSUES.has(msg) || STAFF_ISSUES.has(msg)) {
      out[field] = t(`adminErrors.issue.${msg}`);
    } else if (
      issue.code === 'too_small' &&
      'minimum' in issue &&
      issue.minimum === 1 &&
      !FIELD_KEYS[field]
    ) {
      out[field] = t('validation.required');
    } else if (issue.code === 'invalid_type' && !FIELD_KEYS[field]) {
      out[field] = t('validation.required');
    } else {
      out[field] = t(FIELD_KEYS[field] ?? 'validation.invalid');
    }
  }
  return out;
}

/** Validate one value with its shared schema; returns a translated message or null. */
export function validateField(
  t: TFunction,
  field: string,
  schema: z.ZodType,
  value: unknown,
): string | null {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const issues = r.error.issues.map((i) => ({ ...i, path: [field] }));
  return fieldErrors(t, issues)[field] ?? null;
}
