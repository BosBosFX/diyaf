import { DEFAULT_TIMEZONE } from '../constants';
// Runtime cycle with ./index is safe: localDateTimeParts is only called inside functions.
import { localDateTimeParts } from './index';

/*
 * 12-hour clock contract (M6, ARCHITECTURE §15.1.4, decisions #129, #136). Owner:
 * accounting-zatca-specialist. User decision: every displayed time is 12-hour with ص/م in Arabic
 * and AM/PM in English (POS, KDS, receipts, X/Z, reports), hours and minutes only: NO seconds
 * anywhere on screen or paper, no leading zero on the hour ('3:04 م', '3:04 PM', '12:05 ص').
 * Machine formats are unchanged: ISO instants in data, ZATCA tag 3 / json-v1 `issuedAt`
 * (formatZatcaTimestamp, UTC, whole seconds), CSV `YYYY-MM-DD` and 24 h `HH:mm` where a CSV has a time.
 */

export type DayPeriod = 'am' | 'pm';

export const DAY_PERIOD_LABELS: Readonly<Record<DayPeriod, { ar: string; en: string }>> = {
  am: { ar: 'ص', en: 'AM' },
  pm: { ar: 'م', en: 'PM' },
};

export interface LocalDateTime12 {
  /** 'YYYY-MM-DD' in timeZone (same as localDateTimeParts().date). */
  date: string;
  /**
   * 'h:mm': hour 1..12 without a leading zero, 2-digit minutes, no seconds.
   * 00:05 → '12:05' am; 09:30 → '9:30' am; 12:30 → '12:30' pm; 18:04:59 → '6:04' pm (seconds dropped, not rounded).
   */
  time: string;
  period: DayPeriod;
}

/**
 * Wall clock of an instant in `timeZone`, 12-hour, minutes precision. Built on the same cached
 * formatter as localDateTimeParts (h23 parts converted arithmetically; no locale-dependent output).
 * Example: ('2026-11-19T15:04:05Z') → { date:'2026-11-19', time:'6:04', period:'pm' }.
 * @throws RangeError on an invalid instant or unknown timeZone.
 */
export function localDateTimeParts12(
  instant: string | Date,
  timeZone: string = DEFAULT_TIMEZONE,
): LocalDateTime12 {
  // Same cached h23 formatter as localDateTimeParts; seconds are dropped (truncated), never rounded.
  const { date, time } = localDateTimeParts(instant, timeZone);
  return { date, ...to12Hour(time) };
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

/**
 * Converts a 24-hour 'HH:mm' or 'HH:mm:ss' string ('00'..'23') to 12-hour 'h:mm' parts; seconds
 * are dropped: '00:05' → { time:'12:05', period:'am' }, '18:04:05' → { time:'6:04', period:'pm' }.
 * @throws RangeError on a malformed string.
 */
export function to12Hour(hhmm: string): { time: string; period: DayPeriod } {
  const m = typeof hhmm === 'string' ? HHMM.exec(hhmm) : null;
  if (!m)
    throw new RangeError(
      `to12Hour(): expected 'HH:mm' or 'HH:mm:ss' (00-23), got '${String(hhmm)}'`,
    );
  const h24 = Number(m[1]);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { time: `${h12}:${m[2]}`, period: h24 < 12 ? 'am' : 'pm' };
}
