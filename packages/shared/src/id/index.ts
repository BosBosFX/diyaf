import { v7 } from 'uuid';

/**
 * New UUIDv7 (RFC 9562) in lowercase canonical form, e.g. '019a9f2e-7c41-7d3a-9b1e-4f0c2d8a6e15'.
 *
 * Backed by `uuid` v14, which:
 * - draws randomness from `crypto.getRandomValues` (available in non-secure browser contexts such as
 *   http://<lan-ip> on a tablet, and globally in Node 24); it never uses `crypto.randomUUID` or
 *   `crypto.subtle`, which need a secure context;
 * - is monotonic per JS realm: within the same millisecond (or if the clock steps backwards) it
 *   keeps the last timestamp and increments a 32-bit counter seeded from random bits, rolling the
 *   timestamp forward by 1 ms on overflow. So ids from one device sort in creation order
 *   (string order = byte order = creation order), which the outbox relies on.
 * Monotonicity is NOT guaranteed across tabs/workers or devices; it does not need to be.
 */
export function newId(): string {
  return v7();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * True for a canonical 8-4-4-4-12 hex UUID with an RFC 9562 version (1-8) and variant (10xx).
 * Case-insensitive, matching zod's `z.uuid()` and Postgres input. The nil and max UUIDs, braces,
 * 'urn:uuid:' prefixes and surrounding whitespace are rejected. Non-strings return false.
 */
export function isUuid(v: string): boolean {
  return typeof v === 'string' && UUID_RE.test(v);
}

/**
 * Epoch milliseconds stored in the first 48 bits of a UUIDv7.
 * Note: if `newId` had to roll the timestamp forward on counter overflow (>2^32 ids in one ms;
 * never happens in practice), this can be a few ms ahead of the wall clock.
 * @throws TypeError if `id` is not a UUIDv7.
 */
export function idTimestamp(id: string): number {
  if (typeof id !== 'string' || !UUID_V7_RE.test(id)) {
    throw new TypeError(`idTimestamp: not a UUIDv7: ${String(id)}`);
  }
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
