import { reportQuerySchema } from '@diyaf/shared';

/** First day of the month of a 'YYYY-MM-DD' date. */
export function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Default report range (ARCHITECTURE §13.7): the month so far, in the tenant's business date. */
export function defaultRange(today: string): { from: string; to: string } {
  return { from: firstOfMonth(today), to: today };
}

/** Error code from the shared range rules, or null when the range is valid. */
export function rangeError(from: string, to: string): string | null {
  if (!from || !to) return 'invalid_date';
  const r = reportQuerySchema.safeParse({ from, to });
  if (r.success) return null;
  const msg = r.error.issues[0]?.message;
  return msg === 'from_after_to' || msg === 'range_too_long' ? msg : 'invalid_date';
}
