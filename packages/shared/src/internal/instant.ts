/** Parses an instant (ISO string or Date) into a fresh Date. Internal (not exported from the barrel). */
export function toInstant(instant: string | Date): Date {
  if (typeof instant === 'string' && instant.trim() === '') {
    throw new RangeError('Invalid instant: empty string');
  }
  const d = instant instanceof Date ? new Date(instant.getTime()) : new Date(instant);
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid instant: ${String(instant)}`);
  return d;
}
