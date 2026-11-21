import { DEFAULT_TIMEZONE } from '../constants';
import { toInstant } from '../internal/instant';

// M6 (§15.1.4): 12-hour display helpers.
export * from './clock12';

/*
 * Time helpers (M2.2, owner: accounting-zatca-specialist). Pure; use Intl.DateTimeFormat with an
 * explicit `timeZone` (never the host's local zone). Output always uses Latin digits.
 * Note: packages/shared has no DOM types (tsconfig types: []); Intl is in the ES lib.
 */

/** One cached formatter per timeZone (creating Intl formatters is comparatively slow). */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // Throws RangeError for an unknown timeZone. 'en-US' + latn + h23 gives stable numeric parts.
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

type WallClock = {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
};

function wallClock(instant: string | Date, timeZone: string): WallClock {
  const d = toInstant(instant);
  const parts: Record<string, string> = {};
  for (const p of formatterFor(timeZone).formatToParts(d)) parts[p.type] = p.value;
  const year = parts.year ?? '';
  if (!/^\d{1,4}$/.test(year))
    throw new RangeError(`Instant out of the supported range: ${String(instant)}`);
  return {
    year: year.padStart(4, '0'),
    month: parts.month ?? '',
    day: parts.day ?? '',
    // Some engines print midnight as '24' even with h23; normalise defensively.
    hour: parts.hour === '24' ? '00' : (parts.hour ?? ''),
    minute: parts.minute ?? '',
    second: parts.second ?? '',
  };
}

/**
 * The business date ('YYYY-MM-DD') of an instant in the tenant's timezone.
 * A shift's businessDate = businessDateOf(shift.openedAt, tenant.timezone); every order, payment,
 * invoice and cash movement of that shift copies the SHIFT's businessDate (even after midnight).
 * Example: businessDateOf('2026-11-19T21:30:00Z') → '2026-11-20' (00:30 in Riyadh, UTC+3).
 * @throws RangeError on an invalid instant or unknown timeZone.
 */
export function businessDateOf(
  instant: string | Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const w = wallClock(instant, timeZone);
  return `${w.year}-${w.month}-${w.day}`;
}

/**
 * Wall-clock parts of an instant in `timeZone`, for receipts and screens:
 * `{ date: 'YYYY-MM-DD', time: 'HH:mm:ss' }` (24 h, Latin digits).
 * Example: ('2026-11-19T15:04:05Z') → { date: '2026-11-19', time: '18:04:05' }.
 * @throws RangeError on an invalid instant or unknown timeZone.
 */
export function localDateTimeParts(
  instant: string | Date,
  timeZone: string = DEFAULT_TIMEZONE,
): { date: string; time: string } {
  const w = wallClock(instant, timeZone);
  return { date: `${w.year}-${w.month}-${w.day}`, time: `${w.hour}:${w.minute}:${w.second}` };
}
