/*
 * Byte helpers for zatca/ (internal, not exported from the barrel). Shared has no DOM types, so
 * btoa/atob/TextDecoder are not used: base64 (RFC 4648 §4, standard alphabet, padded) and a strict
 * UTF-8 decoder are implemented here. UTF-8 encoding uses @noble/hashes utf8ToBytes.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = new Map<string, number>([...ALPHABET].map((c, i) => [c, i]));

/** Standard base64 with '=' padding. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += ALPHABET[(n >> 18) & 63];
    out += ALPHABET[(n >> 12) & 63];
    out += i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? ALPHABET[n & 63] : '=';
  }
  return out;
}

/**
 * Strict decoder for padded standard base64 (length multiple of 4, no whitespace, canonical
 * padding bits). @throws RangeError on anything else.
 */
export function base64ToBytes(b64: string): Uint8Array {
  if (typeof b64 !== 'string' || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    throw new RangeError('Invalid base64');
  }
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((b64.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < b64.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => {
      const ch = b64[i + k] ?? '=';
      return ch === '=' ? 0 : (LOOKUP.get(ch) ?? 0);
    });
    const n = ((c[0] ?? 0) << 18) | ((c[1] ?? 0) << 12) | ((c[2] ?? 0) << 6) | (c[3] ?? 0);
    const last = i + 4 === b64.length;
    if (last && pad === 2 && (n & 0xffff) !== 0)
      throw new RangeError('Invalid base64 padding bits');
    if (last && pad === 1 && (n & 0xff) !== 0) throw new RangeError('Invalid base64 padding bits');
    out[o++] = (n >> 16) & 0xff;
    if (o < out.length) out[o++] = (n >> 8) & 0xff;
    if (o < out.length) out[o++] = n & 0xff;
  }
  return out;
}

/**
 * Strict UTF-8 decoder (rejects overlong forms, surrogates, code points > U+10FFFF and truncated
 * sequences). @throws RangeError on malformed input.
 */
export function utf8BytesToString(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  const cont = (k: number): number => {
    const b = bytes[k];
    if (b === undefined || (b & 0xc0) !== 0x80) throw new RangeError('Malformed UTF-8');
    return b & 0x3f;
  };
  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    let cp: number;
    if (b0 < 0x80) {
      cp = b0;
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      cp = ((b0 & 0x1f) << 6) | cont(i + 1);
      i += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      cp = ((b0 & 0x0f) << 12) | (cont(i + 1) << 6) | cont(i + 2);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) throw new RangeError('Malformed UTF-8');
      i += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      cp = ((b0 & 0x07) << 18) | (cont(i + 1) << 12) | (cont(i + 2) << 6) | cont(i + 3);
      if (cp < 0x10000 || cp > 0x10ffff) throw new RangeError('Malformed UTF-8');
      i += 4;
    } else {
      throw new RangeError('Malformed UTF-8');
    }
    out += String.fromCodePoint(cp);
  }
  return out;
}
