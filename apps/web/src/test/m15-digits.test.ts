import { normalizeDigits, toLatinDigits } from '../lib/digits';

describe('toLatinDigits', () => {
  it('maps Arabic-Indic and Persian digits', () => {
    expect(toLatinDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(toLatinDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
    expect(toLatinDigits('a٥b')).toBe('a5b');
  });
});

describe('normalizeDigits', () => {
  it('id: digits only, spaces and dashes stripped, length applied after normalising', () => {
    expect(normalizeDigits('300 000 000 000 003', 'id', 15)).toBe('300000000000003');
    expect(normalizeDigits('٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣', 'id', 15)).toBe('300000000000003');
    expect(normalizeDigits('۳۰۰-۰۰۰ ۰۰۰', 'id', 15)).toBe('300000000');
    expect(normalizeDigits('1234567890123456789', 'id', 15)).toBe('123456789012345');
  });
  it('integer: strips non-digits and caps', () => {
    expect(normalizeDigits('12a٣4', 'integer', 3)).toBe('123');
    expect(normalizeDigits('1 2 3 4 5', 'integer')).toBe('12345');
  });
  it('decimal: Arabic separators, spaces and spaces, and keeps commas so validation rejects them', () => {
    expect(normalizeDigits('١٢٫٥٠', 'decimal')).toBe('12.50');
    expect(normalizeDigits('1 234.5', 'decimal')).toBe('1234.5');
    expect(normalizeDigits('1٬234٫5', 'decimal')).toBe('1٬234.5');
    expect(normalizeDigits('12,50', 'decimal')).toBe('12,50');
    expect(normalizeDigits('12.5x', 'decimal')).toBe('12.5x');
  });
  it('phone: keeps one leading plus, drops spaces, dashes and brackets', () => {
    expect(normalizeDigits('+966 (50) 123-4567', 'phone')).toBe('+966501234567');
    expect(normalizeDigits('٠٥٠ ١٢٣', 'phone')).toBe('050123');
    expect(normalizeDigits('05+0', 'phone')).toBe('050');
  });
});
