import { describe, expect, it } from 'vitest';
import { businessDateOf, localDateTimeParts } from './index';

describe('businessDateOf (Asia/Riyadh, UTC+3, no DST)', () => {
  it.each([
    ['2026-11-19T21:30:00Z', '2026-11-20'], // 00:30 Riyadh
    ['2026-11-19T20:59:59Z', '2026-11-19'], // 23:59:59 Riyadh
    ['2026-11-19T21:00:00Z', '2026-11-20'], // midnight exactly
    ['2026-12-31T21:00:00Z', '2027-01-01'], // year boundary
    ['2028-02-28T21:00:00Z', '2028-02-29'], // leap day
    ['2026-11-20T01:30:00+04:00', '2026-11-20'], // offset input: 21:30Z → 00:30 Riyadh
  ])('%s → %s', (instant, date) => expect(businessDateOf(instant)).toBe(date));

  it('accepts Date and other zones', () => {
    expect(businessDateOf(new Date(Date.UTC(2026, 10, 19, 23, 0)))).toBe('2026-11-20');
    expect(businessDateOf('2026-11-19T23:00:00Z', 'UTC')).toBe('2026-11-19');
    expect(businessDateOf('2026-11-19T23:00:00Z', 'America/New_York')).toBe('2026-11-19');
  });

  it('throws RangeError on an invalid instant or unknown zone', () => {
    expect(() => businessDateOf('nope')).toThrow(RangeError);
    expect(() => businessDateOf('')).toThrow(RangeError);
    expect(() => businessDateOf(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => businessDateOf('2026-11-19T00:00:00Z', 'Mars/Olympus')).toThrow(RangeError);
  });
});

describe('localDateTimeParts', () => {
  it.each([
    ['2026-11-19T15:04:05Z', { date: '2026-11-19', time: '18:04:05' }],
    ['2026-11-19T21:00:00Z', { date: '2026-11-20', time: '00:00:00' }], // midnight is 00, never 24
    ['2026-11-19T20:59:59.999Z', { date: '2026-11-19', time: '23:59:59' }],
    ['2026-01-05T06:07:08Z', { date: '2026-01-05', time: '09:07:08' }],
  ])('%s → %j', (instant, parts) => expect(localDateTimeParts(instant)).toEqual(parts));

  it('uses Latin digits whatever the host locale', () => {
    const { date, time } = localDateTimeParts('2026-11-19T15:04:05Z');
    expect(`${date} ${time}`).toMatch(/^[0-9: -]+$/);
  });
});
