import { z } from 'zod';

export const uuidSchema = z.string().uuid();
export const isoDateTimeSchema = z.string().datetime();
/** Business date, YYYY-MM-DD. */
export const businessDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/**
 * Days since 1970-01-01 of a 'YYYY-MM-DD' date (UTC arithmetic, no timezone involved), or NaN
 * when the string is not a real calendar date (e.g. '2026-02-30'). M4: report ranges.
 */
export function businessDateDayNumber(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return NaN;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return NaN;
  }
  return Math.round(ms / 86_400_000);
}
/** A business date that is also a real calendar date (M4 inputs: report ranges, expenseDate). */
export const calendarDateSchema = businessDateSchema.refine(
  (v) => !Number.isNaN(businessDateDayNumber(v)),
  'invalid_date',
);
/** Integer halalas, never negative. */
export const halalasSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** Upper bound for a menu price or modifier price delta: 100,000.00 SAR (catches typos). */
export const MAX_MENU_PRICE = 10_000_000;
/** VAT-inclusive menu price / price delta in halalas. */
export const priceSchema = halalasSchema.max(MAX_MENU_PRICE);
/** Basis points 0..10000 (1500 = 15%). */
export const basisPointsSchema = z.number().int().min(0).max(10_000);
export const sortOrderSchema = z.number().int().min(0).max(1_000_000);
/** Optimistic-lock version sent with every PATCH. */
export const versionSchema = z.number().int().min(1);

/** One language of a display name: trimmed, 1..80 chars. */
export const nameSchema = z.string().trim().min(1).max(80);
/** Spread into z.object({...}) for the bilingual NOT NULL name pair. */
export const bilingualNameShape = { nameAr: nameSchema, nameEn: nameSchema };

/**
 * Email input: trimmed and lower-cased BEFORE the format check (fixes the M0 login bug where
 * ' a@b.c ' was rejected). Output is the normalised value that is stored and compared.
 */
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
/** Write-only password. Not trimmed. bcrypt only uses the first 72 bytes. */
export const passwordSchema = z.string().min(8).max(72);
/** Write-only 4–6 digit PIN (Latin digits). */
export const pinSchema = z.string().regex(/^\d{4,6}$/, 'PIN must be 4 to 6 digits');
/** Saudi VAT number: 15 digits, starts and ends with 3. */
export const vatNumberSchema = z
  .string()
  .trim()
  .regex(/^3\d{13}3$/, 'VAT number must be 15 digits starting and ending with 3');
/** Commercial registration number: 10 digits. */
export const crNumberSchema = z
  .string()
  .trim()
  .regex(/^\d{10}$/, 'CR number must be 10 digits');
export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Colour must be #RRGGBB');
/** Loose phone check: optional +, 7..20 digits/spaces/dashes. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 -]{5,18}[0-9]$/, 'Invalid phone number');

/**
 * Nullable free text for an optional DB text column: trims; '' and null both become null.
 * Use for PATCH (`null` clears) and create (omit = null).
 */
export function nullableText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v): string | null => (v === '' ? null : v));
}

/**
 * Nullable formatted string (VAT/CR number, colour, upload URL, …): '' and null become null,
 * anything else must pass `schema`.
 */
export function nullableFormat<T extends z.ZodType<string, string>>(schema: T) {
  return z
    .union([z.literal(''), schema])
    .nullable()
    .transform((v: unknown): z.output<T> | null =>
      v === '' || v === null ? null : (v as z.output<T>),
    );
}

export const idParamsSchema = z.object({ id: uuidSchema });
export type IdParams = z.infer<typeof idParamsSchema>;

/** `?branchId=` for branch-scoped back-office reads (see ARCHITECTURE §3.3 branch resolution). */
export const branchQuerySchema = z.object({ branchId: uuidSchema.optional() });
export type BranchQuery = z.infer<typeof branchQuerySchema>;

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).optional(),
});

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
export function listSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item) });
}
