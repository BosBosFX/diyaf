import { INVOICE_NUMBER_PATTERN } from '../schemas/sales';

/** Minimum digits of the counter in an invoice number. */
export const INVOICE_COUNTER_DIGITS = 6;

const DEVICE_CODE_PATTERN = /^[A-Z][0-9]{2,}$/;

/**
 * '<deviceCode>-<counter zero-padded to 6>': ('P01', 42) → 'P01-000042'. Counters above 999999
 * simply use more digits ('P01-1000000'). Matches INVOICE_NUMBER_PATTERN.
 * @throws RangeError if counter is not an integer ≥ 1 or deviceCode is not /^[A-Z][0-9]{2,}$/.
 */
export function formatInvoiceNumber(deviceCode: string, counter: number): string {
  if (typeof deviceCode !== 'string' || !DEVICE_CODE_PATTERN.test(deviceCode)) {
    throw new RangeError(`Invalid device code: ${String(deviceCode)}`);
  }
  if (!Number.isSafeInteger(counter) || counter < 1) {
    throw new RangeError(`Invoice counter must be an integer >= 1, got ${String(counter)}`);
  }
  return `${deviceCode}-${String(counter).padStart(INVOICE_COUNTER_DIGITS, '0')}`;
}

/**
 * 'P01-000042' → { deviceCode: 'P01', counter: 42 }; null if it does not match the pattern.
 * Only canonical numbers parse (the exact output of formatInvoiceNumber): 'P01-0000042' (extra
 * leading zero) and 'P01-000000' (counter 0) → null.
 */
export function parseInvoiceNumber(
  invoiceNumber: string,
): { deviceCode: string; counter: number } | null {
  if (typeof invoiceNumber !== 'string' || !INVOICE_NUMBER_PATTERN.test(invoiceNumber)) return null;
  const dash = invoiceNumber.lastIndexOf('-');
  const deviceCode = invoiceNumber.slice(0, dash);
  const counter = Number(invoiceNumber.slice(dash + 1));
  if (!Number.isSafeInteger(counter) || counter < 1) return null;
  if (formatInvoiceNumber(deviceCode, counter) !== invoiceNumber) return null;
  return { deviceCode, counter };
}
