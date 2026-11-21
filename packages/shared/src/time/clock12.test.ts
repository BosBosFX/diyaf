import { describe, expect, it } from 'vitest';
import { formatZatcaTimestamp } from '../zatca';
import { DAY_PERIOD_LABELS, localDateTimeParts, localDateTimeParts12, to12Hour } from './index';

describe('DAY_PERIOD_LABELS', () => {
  it('ص/م in Arabic, AM/PM in English', () => {
    expect(DAY_PERIOD_LABELS).toEqual({ am: { ar: 'ص', en: 'AM' }, pm: { ar: 'م', en: 'PM' } });
  });
});

describe('to12Hour', () => {
  it.each([
    ['00:00', '12:00', 'am'], // midnight
    ['00:05', '12:05', 'am'],
    ['01:00', '1:00', 'am'],
    ['09:30', '9:30', 'am'], // no leading zero on the hour
    ['11:59', '11:59', 'am'],
    ['12:00', '12:00', 'pm'], // noon
    ['12:30', '12:30', 'pm'],
    ['13:00', '1:00', 'pm'],
    ['18:04:05', '6:04', 'pm'], // seconds dropped
    ['18:04:59', '6:04', 'pm'], // truncated, not rounded up to 6:05
    ['23:59:59', '11:59', 'pm'],
  ] as const)('%s → %s %s', (input, time, period) => {
    expect(to12Hour(input)).toEqual({ time, period });
  });

  it.each(['24:00', '7:05', '12:5', '12:60', '12:00:60', '', ' 12:00', '12:00Z', '١٢:٠٠', '12-00'])(
    'throws RangeError on %j',
    (bad) => {
      expect(() => to12Hour(bad)).toThrow(RangeError);
    },
  );
});

describe('localDateTimeParts12 (Asia/Riyadh, UTC+3)', () => {
  it.each([
    ['2026-11-19T15:04:05Z', { date: '2026-11-19', time: '6:04', period: 'pm' }], // JSDoc example
    ['2026-11-19T21:05:00Z', { date: '2026-11-20', time: '12:05', period: 'am' }], // after midnight
    ['2026-11-19T21:00:00Z', { date: '2026-11-20', time: '12:00', period: 'am' }], // midnight exactly
    ['2026-11-20T09:00:00Z', { date: '2026-11-20', time: '12:00', period: 'pm' }], // noon
    ['2026-11-20T06:30:59Z', { date: '2026-11-20', time: '9:30', period: 'am' }], // seconds dropped
    ['2026-11-20T20:59:59Z', { date: '2026-11-20', time: '11:59', period: 'pm' }],
  ] as const)('%s → %o', (instant, expected) => {
    expect(localDateTimeParts12(instant)).toEqual(expected);
  });

  it('agrees with localDateTimeParts on the date and the minute', () => {
    for (let m = 0; m < 24 * 60; m += 7) {
      const iso = new Date(Date.UTC(2026, 10, 19, 0, m, 42)).toISOString();
      const p24 = localDateTimeParts(iso);
      const p12 = localDateTimeParts12(iso);
      expect(p12.date).toBe(p24.date);
      const [hh, mm] = p24.time.split(':').map(Number) as [number, number];
      const back = (Number(p12.time.split(':')[0]) % 12) + (p12.period === 'pm' ? 12 : 0);
      expect(back).toBe(hh);
      expect(Number(p12.time.split(':')[1])).toBe(mm);
      expect(p12.time).toMatch(/^(1[0-2]|[1-9]):[0-5]\d$/);
    }
  });

  it('accepts Date and other zones', () => {
    expect(localDateTimeParts12(new Date(Date.UTC(2026, 10, 19, 15, 4)), 'UTC')).toEqual({
      date: '2026-11-19',
      time: '3:04',
      period: 'pm',
    });
  });

  it('throws RangeError on an invalid instant or unknown zone', () => {
    expect(() => localDateTimeParts12('nope')).toThrow(RangeError);
    expect(() => localDateTimeParts12('2026-11-19T00:00:00Z', 'Mars/Olympus')).toThrow(RangeError);
  });

  it('display only: the ZATCA timestamp (tag 3 / json-v1 issuedAt) keeps whole seconds in UTC', () => {
    const at = '2026-11-19T15:04:05.678Z';
    expect(formatZatcaTimestamp(at)).toBe('2026-11-19T15:04:05Z');
    expect(localDateTimeParts12(at).time).toBe('6:04');
  });
});
