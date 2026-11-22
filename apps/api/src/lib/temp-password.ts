import { randomInt } from 'node:crypto';

/** Unambiguous lower-case alphabet (matches TEMP_PASSWORD_PATTERN): no i, l, o, 0, 1. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Crypto-random temporary password `xxxx-xxxx-xxxx`. Never stored in clear, never logged. */
export function generateTempPassword(): string {
  const chunk = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${chunk()}-${chunk()}-${chunk()}`;
}
