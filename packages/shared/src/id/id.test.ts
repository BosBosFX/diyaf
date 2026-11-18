import { describe, expect, it, vi } from 'vitest';
import { idTimestamp, isUuid, newId } from './index';

const V7_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Adjacent pairs that are not strictly increasing (one expect per test instead of one per id). */
function outOfOrder(ids: string[]): string[] {
  const bad: string[] = [];
  for (let i = 1; i < ids.length; i++) {
    const prev = ids[i - 1] ?? '';
    const cur = ids[i] ?? '';
    if (!(prev < cur)) bad.push(`#${i}: ${prev} >= ${cur}`);
  }
  return bad;
}

describe('newId', () => {
  it('returns a lowercase canonical UUIDv7', () => {
    const bad = Array.from({ length: 1000 }, () => newId()).filter((id) => !V7_LOWER.test(id));
    expect(bad).toEqual([]);
  });

  it('is strictly increasing (string order) across 10k ids in a tight loop', () => {
    const ids = Array.from({ length: 10_000 }, () => newId());
    expect(outOfOrder(ids)).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('stays monotonic when many ids share one millisecond (frozen clock)', () => {
    // Freeze at the real current ms so the generator's state is not pushed into the future.
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const ids = Array.from({ length: 5_000 }, () => newId());
      expect(outOfOrder(ids)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('stays monotonic if the clock steps backwards', () => {
    const before = newId();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 60_000);
    try {
      const after = newId();
      expect(before < after).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('encodes the current time', () => {
    const t0 = Date.now();
    const id = newId();
    const t1 = Date.now();
    const ts = idTimestamp(id);
    expect(ts).toBeGreaterThanOrEqual(t0);
    expect(ts).toBeLessThanOrEqual(t1);
  });

  it('draws randomness from crypto.getRandomValues (works without a secure context)', () => {
    // shared's tsconfig has no DOM/node types, so type the Web Crypto global locally.
    const { crypto } = globalThis as unknown as {
      crypto: { getRandomValues<T extends ArrayBufferView>(a: T): T };
    };
    const spy = vi.spyOn(crypto, 'getRandomValues');
    try {
      newId();
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('isUuid', () => {
  it.each([
    '0190a5c4-8b1e-7c3d-9f00-123456789abc', // v7
    '0190A5C4-8B1E-7C3D-9F00-123456789ABC', // uppercase accepted
    '123e4567-e89b-12d3-a456-426614174000', // v1
    '550e8400-e29b-41d4-a716-446655440000', // v4
    '1ec9414c-232a-6b00-b3c8-9e6bdeced846', // v6
    '320c3d4d-cc00-875b-8ec9-32d5f69181c0', // v8
  ])('accepts %s', (v) => expect(isUuid(v)).toBe(true));

  it.each([
    '',
    '00000000-0000-0000-0000-000000000000', // nil
    'ffffffff-ffff-ffff-ffff-ffffffffffff', // max
    '0190a5c4-8b1e-7c3d-cf00-123456789abc', // variant 11xx
    '0190a5c4-8b1e-9c3d-9f00-123456789abc', // version 9
    '0190a5c48b1e7c3d9f00123456789abc', // no hyphens
    '{0190a5c4-8b1e-7c3d-9f00-123456789abc}',
    'urn:uuid:0190a5c4-8b1e-7c3d-9f00-123456789abc',
    ' 0190a5c4-8b1e-7c3d-9f00-123456789abc',
    '0190a5c4-8b1e-7c3d-9f00-123456789abg',
    '0190a5c4-8b1e-7c3d-9f00-123456789abc0',
  ])('rejects %j', (v) => expect(isUuid(v)).toBe(false));

  it('rejects non-strings at runtime', () => {
    expect(isUuid(123 as unknown as string)).toBe(false);
    expect(isUuid(undefined as unknown as string)).toBe(false);
  });

  it('accepts every newId()', () => {
    const bad = Array.from({ length: 100 }, () => newId()).filter((id) => !isUuid(id));
    expect(bad).toEqual([]);
  });
});

describe('idTimestamp', () => {
  it('decodes the RFC 9562 Appendix A.6 test vector', () => {
    // 017F22E2-79B0-7CC3-98C4-DC0C0C07398F → 0x017F22E279B0 = 1645557742000 = 2022-02-22T19:22:22Z
    expect(idTimestamp('017f22e2-79b0-7cc3-98c4-dc0c0c07398f')).toBe(1645557742000);
    expect(idTimestamp('017F22E2-79B0-7CC3-98C4-DC0C0C07398F')).toBe(1645557742000);
    expect(new Date(1645557742000).toISOString()).toBe('2022-02-22T19:22:22.000Z');
  });

  it('decodes the 48-bit extremes', () => {
    expect(idTimestamp('00000000-0000-7000-8000-000000000000')).toBe(0);
    expect(idTimestamp('ffffffff-ffff-7fff-bfff-ffffffffffff')).toBe(2 ** 48 - 1);
  });

  it('throws TypeError for non-v7 or malformed ids', () => {
    expect(() => idTimestamp('550e8400-e29b-41d4-a716-446655440000')).toThrow(TypeError);
    expect(() => idTimestamp('not-a-uuid')).toThrow(TypeError);
    expect(() => idTimestamp('')).toThrow(TypeError);
  });
});
