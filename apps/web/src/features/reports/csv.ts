import { formatHalalas } from '@diyaf/shared';
import type { Cell, ReportModel } from './model';

/*
 * Client-side CSV from the report model (decision #106). Excel-friendly: UTF-8 with BOM, CRLF
 * line ends, comma separator, RFC 4180 quoting. Money is a signed decimal SAR with two places
 * built with integer math (shared formatter), never a float. Text that a spreadsheet could read
 * as a formula (= + - @ or a leading tab / CR) gets a leading apostrophe.
 */

export const CSV_BOM = '\uFEFF';

/** Signed decimal SAR, dot, no grouping: -1250 → "-12.50". */
export function decimalSar(halalas: number): string {
  return formatHalalas(halalas, { locale: 'en' }).replace(/,/g, '');
}

/** Basis points as a percentage with two places: 1234 → "12.34". */
export function decimalPercent(bp: number): string {
  return decimalSar(bp);
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** Neutralizes spreadsheet formula injection in a text cell. */
export function guardText(v: string): string {
  return FORMULA_START.test(v) ? `'${v}` : v;
}

/** RFC 4180: quote when the field has a comma, quote, CR or LF; double inner quotes. */
export function quote(field: string): string {
  return /[",\r\n]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field;
}

export function cellText(c: Cell): string {
  switch (c.k) {
    case 'money':
      // Magnitude rows (loss / VAT credit) export what the screen shows: the label carries the sign.
      return decimalSar(c.abs ? Math.abs(c.v) : c.v);
    case 'pct':
      return decimalPercent(c.v);
    case 'int':
      return String(c.v);
    case 'date':
      return c.v;
    default:
      return guardText(c.v);
  }
}

/**
 * Single-section reports export their own columns. Multi-section reports (vat-return,
 * profit-loss) get a leading `section` column: `section,label,amount[,vat]`.
 */
export function reportToCsv(model: ReportModel, sectionLabel: string): string {
  const multi = model.sections.length > 1;
  const first = model.sections[0];
  if (!first) return CSV_BOM;
  const lines: string[][] = [];
  lines.push([...(multi ? [sectionLabel] : []), ...first.columns.map((c) => guardText(c.label))]);
  for (const s of model.sections) {
    for (const r of s.rows) {
      const cells = s.columns.map((_, i) => {
        const c = r.cells[i];
        return c ? cellText(c) : '';
      });
      lines.push(multi ? [guardText(s.title ?? ''), ...cells] : cells);
    }
  }
  return CSV_BOM + lines.map((l) => l.map(quote).join(',')).join('\r\n') + '\r\n';
}

export function csvFilename(kind: string, from: string, to: string): string {
  return `diyaf-${kind}-${from}_${to}.csv`;
}

/** Saves the CSV through a temporary object URL. */
export function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
