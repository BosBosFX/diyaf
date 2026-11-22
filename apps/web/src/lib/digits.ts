export type DigitKind = 'id' | 'integer' | 'decimal' | 'phone';

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits to Latin 0-9. */
export function toLatinDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** Whitespace (incl. NBSP, thin space) and bidi marks. */
const IGNORABLE = /[\s‎‏؜‪-‮⁦-⁩]/g;
const DASHES = /[-‐-―−]/g;

/** Normalises typed or pasted text for a numeric field (M15-SPEC B12). Length applies last. */
export function normalizeDigits(raw: string, kind: DigitKind, maxDigits?: number): string {
  const latin = toLatinDigits(raw);
  let out: string;
  switch (kind) {
    case 'id':
    case 'integer':
      out = latin.replace(/\D/g, '');
      return maxDigits === undefined ? out : out.slice(0, maxDigits);
    case 'decimal':
      return latin.replace(/٫/g, '.').replace(IGNORABLE, '');
    case 'phone': {
      out = latin.replace(IGNORABLE, '').replace(DASHES, '').replace(/[().]/g, '');
      const lead = out.startsWith('+') ? '+' : '';
      return lead + out.slice(lead.length).replace(/\+/g, '');
    }
  }
}
