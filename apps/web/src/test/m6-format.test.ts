import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  formatBusinessDate,
  formatDateParts,
  formatDateTimeText,
  formatMoneyText,
} from '../lib/format';
import {
  FORCE_TEXT_CURRENCY,
  getMoneyDisplay,
  initMoneyDisplay,
  setMoneyDisplayForTests,
} from '../lib/money-display';

const strip = (s: string) => s.replace(/[⁦⁩]/g, '');

afterEach(() => setMoneyDisplayForTests('text'));

describe('formatMoneyText', () => {
  it('text display is number first in both languages', () => {
    setMoneyDisplayForTests('text');
    expect(strip(formatMoneyText(2500, 'ar'))).toBe('25.00 ر.س');
    expect(strip(formatMoneyText(2500, 'en'))).toBe('25.00 SAR');
    expect(strip(formatMoneyText(-2960, 'ar'))).toBe('-29.60 ر.س');
  });

  it('sign display puts the sign first with one space in both languages', () => {
    setMoneyDisplayForTests('sign');
    expect(strip(formatMoneyText(125000, 'ar'))).toBe('⃁ 1,250.00');
    expect(strip(formatMoneyText(125000, 'en'))).toBe('⃁ 1,250.00');
  });
});

describe('dates: 12-hour, Riyadh time, no seconds', () => {
  it('formats an instant in Arabic and English', () => {
    // 12:04:59 UTC = 3:04 pm in Riyadh (UTC+3)
    expect(formatDateParts('2026-11-20T12:04:59Z', 'ar')).toEqual({
      date: '2026-11-20',
      time: '3:04',
      period: 'م',
    });
    expect(formatDateParts('2026-11-20T12:04:59Z', 'en')).toEqual({
      date: '20 Nov 2026',
      time: '3:04',
      period: 'PM',
    });
  });

  it('uses the tenant timezone across midnight and 12 ص', () => {
    // 21:05 UTC on the 19th = 00:05 on the 20th in Riyadh
    expect(formatDateParts('2026-11-19T21:05:00Z', 'ar')).toEqual({
      date: '2026-11-20',
      time: '12:05',
      period: 'ص',
    });
  });

  it('text form never has seconds and keeps the parts in order', () => {
    expect(strip(formatDateTimeText('2026-11-20T12:04:59Z', 'ar'))).toBe('2026-11-20 3:04 م');
    expect(formatDateTimeText('2026-11-20T12:04:59Z', 'en')).toBe('20 Nov 2026, 3:04 PM');
  });

  it('invalid instants give empty output instead of throwing', () => {
    expect(formatDateParts('nope', 'ar')).toEqual({ date: '', time: '', period: '' });
    expect(formatDateTimeText('nope', 'en')).toBe('');
  });

  it('business dates are string arithmetic (no UTC shift)', () => {
    expect(formatBusinessDate('2026-01-01', 'en')).toBe('1 Jan 2026');
    expect(formatBusinessDate('2026-01-01', 'ar')).toBe('2026-01-01');
  });
});

describe('money display switch', () => {
  it('is the text fallback in jsdom (no FontFaceSet) and init never throws', async () => {
    expect(FORCE_TEXT_CURRENCY).toBe(false);
    expect(getMoneyDisplay()).toBe('text');
    await expect(initMoneyDisplay()).resolves.toBe('text');
  });
});

describe('riyal font CSS', () => {
  const css = readFileSync(resolve(__dirname, '../styles/index.css'), 'utf8');
  const faces = css.match(/@font-face\s*{[^}]*Riyal Sign[^}]*}/g) ?? [];

  it('declares regular and bold faces limited to U+20C1 (the font also maps A-D)', () => {
    expect(faces).toHaveLength(2);
    for (const f of faces) expect(f).toMatch(/unicode-range:\s*U\+20C1\s*;/);
    expect(faces.some((f) => /font-weight:\s*400/.test(f))).toBe(true);
    expect(faces.some((f) => /font-weight:\s*700/.test(f))).toBe(true);
  });

  it('is only reachable through the font stack as a per-character fallback', () => {
    expect(css).toMatch(/--font-sans:\s*'Tajawal',\s*'Riyal Sign'/);
  });
});
