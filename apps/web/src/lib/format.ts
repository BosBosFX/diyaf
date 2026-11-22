import {
  DAY_PERIOD_LABELS,
  DEFAULT_TIMEZONE,
  formatHalalas,
  formatMoneyParts,
  localDateTimeParts12,
} from '@diyaf/shared';
import { getMoneyDisplay } from './money-display';

type Lang = string;

type Loc = 'ar' | 'en';
const loc = (lang: Lang): Loc => (lang === 'en' ? 'en' : 'ar');

/**
 * Plain-text amount for aria-label, title and toasts (ARCHITECTURE 15.1.1): the shared
 * `formatMoneyParts(...).text` with the current display (sign, or text fallback). JSX uses `Amount`.
 */
export function formatMoneyText(halalas: number, lang: Lang): string {
  return formatMoneyParts(halalas, { locale: loc(lang), display: getMoneyDisplay() }).text;
}

/** Plain "35.50" for editing in an input (no currency, no grouping). */
export function halalasToInput(halalas: number): string {
  return formatHalalas(halalas, { locale: 'en' }).replace(/,/g, '');
}

const PERCENT = /^(\d{1,3})(?:\.(\d{1,2}))?$/;

/** "7.5" → 750 bp, integer-safe. Returns null for anything that is not 0..100 with ≤ 2 decimals. */
export function parsePercentToBp(input: string): number | null {
  const m = PERCENT.exec(input.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)));
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return bp <= 10_000 ? bp : null;
}

/** 750 → "7.5", 1000 → "10" */
export function bpToPercentInput(bp: number): string {
  const whole = Math.floor(bp / 100);
  const frac = bp % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** 'YYYY-MM-DD' -> '2026-11-20' (ar) / '20 Nov 2026' (en). String arithmetic only (no Date shift). */
export function formatBusinessDate(ymd: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  if (lang !== 'en') return ymd;
  return `${Number(m[3])} ${MONTHS_EN[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** 'YYYY-MM-DD' -> 'الاثنين 23 نوفمبر 2026' / 'Monday 23 November 2026' (Latin digits, Gregorian). */
export function formatLongBusinessDate(ymd: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const d = new Date(`${ymd}T00:00:00Z`);
  const loc = lang === 'en' ? 'en-GB' : 'ar-SA-u-ca-gregory-nu-latn';
  const part = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(loc, { ...o, timeZone: 'UTC' }).format(d);
  return `${part({ weekday: 'long' })} ${part({ day: 'numeric', month: 'long', year: 'numeric' })}`;
}

/**
 * Riyadh-time wall clock of an instant, 12-hour, no seconds (ARCHITECTURE 15.1.4).
 * `period` is already translated (ص/م or AM/PM). Returns empty strings for an invalid instant.
 */
export function formatDateParts(
  iso: string,
  lang: Lang,
): { date: string; time: string; period: string } {
  let p;
  try {
    p = localDateTimeParts12(iso, DEFAULT_TIMEZONE);
  } catch {
    return { date: '', time: '', period: '' };
  }
  return {
    date: formatBusinessDate(p.date, lang),
    time: p.time,
    period: DAY_PERIOD_LABELS[p.period][loc(lang)],
  };
}

/** Plain text for title/aria: '2026-11-20 3:04 م' / '20 Nov 2026, 3:04 PM'. Bidi marks keep it readable. */
export function formatDateTimeText(iso: string, lang: Lang): string {
  const p = formatDateParts(iso, lang);
  if (!p.date) return '';
  return lang === 'en'
    ? `${p.date}, ${p.time} ${p.period}`
    : `\u2066${p.date}\u2069 \u2066${p.time}\u2069 ${p.period}`;
}
