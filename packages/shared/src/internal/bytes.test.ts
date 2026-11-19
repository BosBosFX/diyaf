import { utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, utf8BytesToString } from './bytes';

describe('base64 codec (RFC 4648 §10 test vectors)', () => {
  it.each([
    ['', ''],
    ['f', 'Zg=='],
    ['fo', 'Zm8='],
    ['foo', 'Zm9v'],
    ['foob', 'Zm9vYg=='],
    ['fooba', 'Zm9vYmE='],
    ['foobar', 'Zm9vYmFy'],
  ])('%j ↔ %s', (text, b64) => {
    expect(bytesToBase64(utf8ToBytes(text))).toBe(b64);
    expect(utf8BytesToString(base64ToBytes(b64))).toBe(text);
  });

  it('round-trips every byte value', () => {
    const all = new Uint8Array(256).map((_, i) => i);
    expect([...base64ToBytes(bytesToBase64(all))]).toEqual([...all]);
    expect(bytesToBase64(new Uint8Array([0xfb, 0xff]))).toBe('+/8=');
  });

  it('rejects non-canonical or malformed base64', () => {
    for (const bad of ['Zg', 'Zg=', 'Zh==', 'Zm9v Yg==', 'Zm9-', '====', 'Zg==Zg==']) {
      expect(() => base64ToBytes(bad), bad).toThrow(RangeError);
    }
  });
});

describe('utf8BytesToString (strict)', () => {
  it('decodes Arabic and astral characters', () => {
    const s = 'مطعم ضياف 😀';
    expect(utf8BytesToString(utf8ToBytes(s))).toBe(s);
  });

  it.each([
    [[0xc0, 0x80]], // overlong NUL
    [[0xe0, 0x80, 0x80]], // overlong
    [[0xed, 0xa0, 0x80]], // UTF-16 surrogate
    [[0xf4, 0x90, 0x80, 0x80]], // > U+10FFFF
    [[0xd9]], // truncated
    [[0x80]], // lone continuation
  ])('rejects %j', (bytes) => {
    expect(() => utf8BytesToString(new Uint8Array(bytes))).toThrow(RangeError);
  });
});
