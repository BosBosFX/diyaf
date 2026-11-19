import { utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '../internal/bytes';
import { buildQrTlv, formatZatcaAmount, formatZatcaTimestamp, parseQrTlv } from './qr';

/*
 * External test vectors (independent implementations; outputs copied from their READMEs):
 *  - Salla ZATCA (PHP), "Generate Base64 (phase one)": https://github.com/SallaApp/ZATCA
 *  - prgayman/laravel-zatca (PHP) README: https://github.com/prgayman/laravel-zatca
 * Spec: ZATCA Electronic Invoice Security Features Implementation Standards v1.2 §4.1 (length is
 * one unsigned byte of the UTF-8 value length):
 * https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_Security_Features_Implementation_Standards_vF.pdf
 * buildQrTlv does not validate the VAT number format (issueInvoice does), so the vectors' short
 * VAT numbers can be fed in unchanged.
 */
describe('buildQrTlv: external vectors', () => {
  it('matches the Salla README vector exactly', () => {
    const qr = buildQrTlv({
      sellerName: 'Salla',
      sellerVatNumber: '1234567891',
      issuedAt: '2021-07-12T14:25:09Z',
      total: 10000,
      vatTotal: 1500,
    });
    expect(qr).toBe('AQVTYWxsYQIKMTIzNDU2Nzg5MQMUMjAyMS0wNy0xMlQxNDoyNTowOVoEBjEwMC4wMAUFMTUuMDA=');
  });

  it('matches the prgayman/laravel-zatca README vector exactly', () => {
    const qr = buildQrTlv({
      sellerName: 'Zatca',
      sellerVatNumber: '123456789123456',
      issuedAt: '2021-12-01T14:00:09Z',
      total: 10000,
      vatTotal: 1500,
    });
    expect(qr).toBe(
      'AQVaYXRjYQIPMTIzNDU2Nzg5MTIzNDU2AxQyMDIxLTEyLTAxVDE0OjAwOjA5WgQGMTAwLjAwBQUxNS4wMA==',
    );
  });

  it('decodes the external vectors back to their inputs', () => {
    expect(
      parseQrTlv('AQVTYWxsYQIKMTIzNDU2Nzg5MQMUMjAyMS0wNy0xMlQxNDoyNTowOVoEBjEwMC4wMAUFMTUuMDA='),
    ).toEqual({
      sellerName: 'Salla',
      vatNumber: '1234567891',
      timestamp: '2021-07-12T14:25:09Z',
      total: '100.00',
      vatTotal: '15.00',
    });
  });
});

describe('buildQrTlv: §9.2 worked example (Arabic seller name)', () => {
  const input = {
    sellerName: 'مطعم ضياف',
    sellerVatNumber: '300000000000003',
    issuedAt: '2026-11-19T15:04:05.678Z',
    total: 3780,
    vatTotal: 493,
  };
  // Cross-checked with Python: base64(b''.join(bytes([t, len(v)]) + v for t, v in tags)).
  const expected =
    'ARHZhdi32LnZhSDYttmK2KfZgQIPMzAwMDAwMDAwMDAwMDAzAxQyMDI2LTExLTE5VDE1OjA0OjA1WgQFMzcuODAFBDQuOTM=';

  it('encodes the exact base64', () => {
    expect(buildQrTlv(input)).toBe(expected);
  });

  it('uses UTF-8 BYTE lengths: 9 Arabic chars incl. space = 17 bytes (0x11)', () => {
    const bytes = base64ToBytes(buildQrTlv(input));
    expect('مطعم ضياف'.length).toBe(9);
    expect([bytes[0], bytes[1]]).toEqual([1, 17]);
    // tag 2 starts right after the 17 value bytes
    expect([bytes[19], bytes[20]]).toEqual([2, 15]);
    expect([bytes[36], bytes[37]]).toEqual([3, 20]);
    expect([bytes[58], bytes[59]]).toEqual([4, 5]);
    expect([bytes[65], bytes[66]]).toEqual([5, 4]);
    expect(bytes.length).toBe(71);
  });

  it('round-trips through parseQrTlv', () => {
    expect(parseQrTlv(buildQrTlv(input))).toEqual({
      sellerName: 'مطعم ضياف',
      vatNumber: '300000000000003',
      timestamp: '2026-11-19T15:04:05Z',
      total: '37.80',
      vatTotal: '4.93',
    });
  });
});

describe('buildQrTlv: limits and validation', () => {
  const base = {
    sellerName: 'x',
    sellerVatNumber: '300000000000003',
    issuedAt: '2026-01-01T00:00:00Z',
    total: 100,
    vatTotal: 13,
  };

  it('accepts a 127-char Arabic name (254 bytes) and a 255-byte name', () => {
    const name254 = 'ض'.repeat(127);
    expect(utf8ToBytes(name254).length).toBe(254);
    expect(parseQrTlv(buildQrTlv({ ...base, sellerName: name254 })).sellerName).toBe(name254);
    const name255 = `${'ض'.repeat(127)}a`;
    const bytes = base64ToBytes(buildQrTlv({ ...base, sellerName: name255 }));
    expect(bytes[1]).toBe(255);
  });

  it('rejects a name over 255 UTF-8 bytes (128 Arabic chars = 256 bytes) instead of a 2-byte length', () => {
    expect(() => buildQrTlv({ ...base, sellerName: 'ض'.repeat(128) })).toThrow(RangeError);
  });

  it('counts 4-byte UTF-8 (emoji) and 3-byte (Arabic presentation forms) correctly', () => {
    const name = 'ﷲ😀'; // U+FDF2 (3 bytes) + U+1F600 (4 bytes)
    const bytes = base64ToBytes(buildQrTlv({ ...base, sellerName: name }));
    expect(bytes[1]).toBe(7);
    expect(parseQrTlv(buildQrTlv({ ...base, sellerName: name })).sellerName).toBe(name);
  });

  it('rejects empty values and negative / non-integer amounts', () => {
    expect(() => buildQrTlv({ ...base, sellerName: '' })).toThrow(RangeError);
    expect(() => buildQrTlv({ ...base, sellerVatNumber: '' })).toThrow(RangeError);
    expect(() => buildQrTlv({ ...base, total: -1 })).toThrow(RangeError);
    expect(() => buildQrTlv({ ...base, vatTotal: 1.5 })).toThrow(RangeError);
    expect(() => buildQrTlv({ ...base, issuedAt: 'not a date' })).toThrow(RangeError);
  });

  it('encodes a zero-total invoice (100 % discount) as 0.00 / 0.00', () => {
    const f = parseQrTlv(buildQrTlv({ ...base, total: 0, vatTotal: 0 }));
    expect([f.total, f.vatTotal]).toEqual(['0.00', '0.00']);
  });
});

describe('parseQrTlv: malformed input', () => {
  it('rejects bad base64, truncation, wrong tag order and missing tags', () => {
    expect(() => parseQrTlv('not base64!')).toThrow(RangeError);
    expect(() => parseQrTlv('AQ==')).toThrow(RangeError); // header only (tag 1, no length)
    expect(() => parseQrTlv('AQVTYWxs')).toThrow(RangeError); // tag 1 value truncated
    expect(() => parseQrTlv('AgFh')).toThrow(RangeError); // starts with tag 2
    expect(() => parseQrTlv('AQFh')).toThrow(RangeError); // only tag 1
  });

  it('ignores trailing Phase 2 tags (6..9) but rejects others', () => {
    const p1 = base64ToBytes(
      buildQrTlv({
        sellerName: 'a',
        sellerVatNumber: 'b',
        issuedAt: '2026-01-01T00:00:00Z',
        total: 1,
        vatTotal: 0,
      }),
    );
    const withTag6 = new Uint8Array([...p1, 6, 2, 0xab, 0xcd]);
    const withTag10 = new Uint8Array([...p1, 10, 1, 0]);
    const b64 = bytesToBase64;
    expect(parseQrTlv(b64(withTag6)).sellerName).toBe('a');
    expect(() => parseQrTlv(b64(withTag10))).toThrow(RangeError);
  });

  it('rejects invalid UTF-8 in a value', () => {
    const bad = new Uint8Array([1, 2, 0xc3, 0x28, 2, 1, 0x31, 3, 1, 0x31, 4, 1, 0x31, 5, 1, 0x31]);
    expect(() => parseQrTlv(bytesToBase64(bad))).toThrow(RangeError);
  });
});

describe('formatZatcaAmount', () => {
  it.each([
    [3780, '37.80'],
    [493, '4.93'],
    [5, '0.05'],
    [0, '0.00'],
    [100, '1.00'],
    [123456789, '1234567.89'], // no grouping
    [-250, '-2.50'],
  ])('%i → %s', (h, s) => expect(formatZatcaAmount(h)).toBe(s));

  it('rejects non-integers', () => {
    expect(() => formatZatcaAmount(1.5)).toThrow(RangeError);
  });
});

describe('formatZatcaTimestamp', () => {
  it('truncates (never rounds) to whole seconds in UTC', () => {
    expect(formatZatcaTimestamp('2026-11-19T15:04:05.999Z')).toBe('2026-11-19T15:04:05Z');
    expect(formatZatcaTimestamp('2026-11-19T15:04:05Z')).toBe('2026-11-19T15:04:05Z');
  });

  it('converts offsets to UTC and accepts Date', () => {
    expect(formatZatcaTimestamp('2026-11-19T18:04:05+03:00')).toBe('2026-11-19T15:04:05Z');
    expect(formatZatcaTimestamp(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 600)))).toBe(
      '2026-01-02T03:04:05Z',
    );
  });

  it('rejects invalid instants', () => {
    expect(() => formatZatcaTimestamp('')).toThrow(RangeError);
    expect(() => formatZatcaTimestamp('2026-13-45')).toThrow(RangeError);
    expect(() => formatZatcaTimestamp(new Date(Number.NaN))).toThrow(RangeError);
  });
});
