import { utf8ToBytes } from '@noble/hashes/utils.js';
import { assertHalalas, type Halalas } from '../money';
import { base64ToBytes, bytesToBase64, utf8BytesToString } from '../internal/bytes';
import { toInstant } from '../internal/instant';

/*
 * ZATCA Phase 1 QR (M2.1, owner: accounting-zatca-specialist). ARCHITECTURE §9.
 * TLV: for each tag 1..5 in order: [tag byte][length byte = UTF-8 byte length][UTF-8 value];
 * the concatenation is base64-encoded (standard alphabet, with padding). The QR symbol encodes
 * this base64 TEXT as-is.
 * No btoa/TextEncoder (shared has no DOM types): use @noble/hashes/utils utf8ToBytes and a local
 * base64 codec.
 *
 * Spec: ZATCA "Electronic Invoice Security Features Implementation Standards" v1.2, §4.1
 * (https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_Security_Features_Implementation_Standards_vF.pdf):
 * "Length: the length of the byte array resulted from the UTF8 encoding of the field value. The
 * length shall be stored in one byte" / "an unsigned 8-bit integer". So there is NO multi-byte
 * (BER) length form: every value must be 1..255 UTF-8 bytes, and we throw rather than emit an
 * invalid QR. Arabic letters are 2 bytes each in UTF-8, so a 255-byte limit is ~127 Arabic chars
 * (invoice.sellerName is capped at 200 chars by the DTO, so very long Arabic names would throw
 * here and must be shortened in settings). The same section caps the base64 text at 700 chars:
 * with a 255-byte name, a 15-digit VAT number, a 20-byte timestamp and two amounts of ≤ 17 bytes
 * the TLV is ≤ 334 bytes (≤ 448 base64 chars), so the 700 guard below only trips on garbage input.
 */

/** Tags 1..5 (Phase 1). Phase 2 adds 6..9 (hash, signature, public key, CA stamp). */
const TAG = { sellerName: 1, vatNumber: 2, timestamp: 3, total: 4, vatTotal: 5 } as const;
const MAX_TLV_VALUE_BYTES = 255;
/** ZATCA §4.1: "Base64 format with up to 700 characters". */
const MAX_QR_BASE64_CHARS = 700;

/** Decoded tag values, all strings exactly as encoded. */
export type ZatcaQrFields = {
  /** Tag 1. */
  sellerName: string;
  /** Tag 2: 15 digits. */
  vatNumber: string;
  /** Tag 3: 'YYYY-MM-DDTHH:mm:ssZ'. */
  timestamp: string;
  /** Tag 4: total incl. VAT, '123.45'. */
  total: string;
  /** Tag 5: VAT total, '16.10'. */
  vatTotal: string;
};

export type QrInvoiceInput = {
  sellerName: string;
  sellerVatNumber: string;
  /** Any ISO instant; formatted with formatZatcaTimestamp. */
  issuedAt: string;
  total: Halalas;
  vatTotal: Halalas;
};

/**
 * Halalas → plain SAR decimal with exactly 2 decimals, no grouping: 3780 → '37.80', 5 → '0.05'.
 * Negative input gets a leading '-' (never used for the QR: buildQrTlv rejects negatives).
 */
export function formatZatcaAmount(h: Halalas): string {
  assertHalalas(h, 'formatZatcaAmount amount');
  const abs = Math.abs(h);
  const frac = abs % 100;
  const whole = (abs - frac) / 100;
  return `${h < 0 ? '-' : ''}${whole}.${String(frac).padStart(2, '0')}`;
}

const ZATCA_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Canonical ZATCA timestamp, UTC, whole seconds (truncated, not rounded):
 * '2026-11-19T15:04:05.678Z' → '2026-11-19T15:04:05Z'. Also used for invoice.issuedAt
 * (the device sets issuedAt = formatZatcaTimestamp(new Date())) and in the json-v1 payload.
 * @throws RangeError on an invalid instant.
 */
export function formatZatcaTimestamp(instant: string | Date): string {
  // toISOString() is always UTC with milliseconds: slicing truncates to whole seconds.
  const iso = toInstant(instant).toISOString();
  const out = `${iso.slice(0, 19)}Z`;
  if (!ZATCA_TS.test(out))
    throw new RangeError(`Instant outside years 0000-9999: ${String(instant)}`);
  return out;
}

function tlv(tag: number, value: string, label: string): Uint8Array {
  const bytes = utf8ToBytes(value);
  if (bytes.length === 0) throw new RangeError(`QR ${label} (tag ${tag}) must not be empty`);
  if (bytes.length > MAX_TLV_VALUE_BYTES) {
    throw new RangeError(
      `QR ${label} (tag ${tag}) is ${bytes.length} UTF-8 bytes; ZATCA allows at most ${MAX_TLV_VALUE_BYTES} (one-byte length)`,
    );
  }
  const out = new Uint8Array(bytes.length + 2);
  out[0] = tag;
  out[1] = bytes.length;
  out.set(bytes, 2);
  return out;
}

/**
 * Builds the base64 TLV for tags 1–5 (seller name, VAT number, timestamp, total, VAT total).
 * @throws RangeError if any value is empty or longer than 255 UTF-8 bytes.
 */
export function buildQrTlv(input: QrInvoiceInput): string {
  assertHalalas(input.total, 'QR total');
  assertHalalas(input.vatTotal, 'QR vatTotal');
  if (input.total < 0 || input.vatTotal < 0)
    throw new RangeError('QR amounts must be non-negative');
  const parts = [
    tlv(TAG.sellerName, input.sellerName, 'seller name'),
    tlv(TAG.vatNumber, input.sellerVatNumber, 'VAT number'),
    tlv(TAG.timestamp, formatZatcaTimestamp(input.issuedAt), 'timestamp'),
    tlv(TAG.total, formatZatcaAmount(input.total), 'total'),
    tlv(TAG.vatTotal, formatZatcaAmount(input.vatTotal), 'VAT total'),
  ];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  const b64 = bytesToBase64(all);
  if (b64.length > MAX_QR_BASE64_CHARS) {
    throw new RangeError(
      `QR base64 is ${b64.length} chars; ZATCA allows at most ${MAX_QR_BASE64_CHARS}`,
    );
  }
  return b64;
}

/**
 * Inverse of buildQrTlv (tests, e2e QR check). @throws RangeError on malformed TLV.
 * Tags 1..5 must appear exactly once, in order, first. Trailing Phase 2 tags (6..9) are
 * tolerated and ignored, so a Phase 2 QR can still be read.
 */
export function parseQrTlv(base64: string): ZatcaQrFields {
  const bytes = base64ToBytes(base64);
  const values: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const tag = bytes[i];
    const len = bytes[i + 1];
    if (tag === undefined || len === undefined)
      throw new RangeError('Malformed TLV: truncated header');
    if (i + 2 + len > bytes.length)
      throw new RangeError(`Malformed TLV: tag ${tag} value truncated`);
    const value = bytes.subarray(i + 2, i + 2 + len);
    i += 2 + len;
    if (values.length < 5) {
      if (tag !== values.length + 1) {
        throw new RangeError(`Malformed TLV: expected tag ${values.length + 1}, got ${tag}`);
      }
      values.push(utf8BytesToString(value));
    } else if (tag < 6 || tag > 9) {
      throw new RangeError(`Malformed TLV: unexpected tag ${tag}`);
    }
  }
  const [sellerName, vatNumber, timestamp, total, vatTotal] = values;
  if (
    sellerName === undefined ||
    vatNumber === undefined ||
    timestamp === undefined ||
    total === undefined ||
    vatTotal === undefined
  ) {
    throw new RangeError('Malformed TLV: tags 1-5 are required');
  }
  return { sellerName, vatNumber, timestamp, total, vatTotal };
}
