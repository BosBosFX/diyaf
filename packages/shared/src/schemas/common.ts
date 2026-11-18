import { z } from 'zod';

export const uuidSchema = z.string().uuid();
export const isoDateTimeSchema = z.string().datetime();
/** Business date, YYYY-MM-DD. */
export const businessDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Integer halalas, never negative. */
export const halalasSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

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
