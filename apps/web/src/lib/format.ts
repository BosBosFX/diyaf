import { formatHalalas } from '@diyaf/shared';

type Lang = string;

/** The one money formatter: "1,250.00 ر.س" (ar) / "SAR 1,250.00" (en). Render inside <bdi dir="ltr">. */
export function formatMoney(halalas: number, lang: Lang): string {
  return formatHalalas(halalas, { locale: lang === 'en' ? 'en' : 'ar', currency: true });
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

/** Gregorian date + time with Latin digits (Arabic locale defaults to Hijri otherwise). */
export function formatDateTime(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const locale = lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
