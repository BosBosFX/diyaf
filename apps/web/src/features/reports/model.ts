import type { ReportKind } from '@diyaf/shared';

/*
 * One neutral table model per report. The on-screen table, the A4 print and the CSV export are all
 * rendered from it (ARCHITECTURE §13.7: "column definitions shared by table, print and CSV"), so
 * the three can never disagree. Money cells carry integer halalas; text is already localized.
 */

export type Cell =
  | { k: 'text'; v: string }
  | { k: 'date'; v: string }
  /** `abs`: show the magnitude (the row label already says loss / credit); the value stays signed for CSV. */
  | { k: 'money'; v: number; abs?: boolean }
  | { k: 'int'; v: number }
  | { k: 'pct'; v: number }; // basis points

export interface Column {
  key: string;
  label: string;
  /** figures: aligned to the inline end */
  numeric: boolean;
  /** Journal: shown once per entry on screen/print, repeated on every CSV row. */
  entryLevel?: boolean;
  /** The row's `href` (if any) wraps this cell. */
  link?: boolean;
  /** Dates, codes, references, sources: never wrap mid-value (P2-20). */
  nowrap?: boolean;
}

export interface Row {
  cells: Cell[];
  /** Rows sharing a group belong to one document (journal entry lines). */
  group?: string;
  href?: string;
  /** Totals / sub-totals. */
  strong?: boolean;
  /** Figures in the danger colour (a loss). */
  tone?: 'danger';
  /** Quiet row (a day with no sales). */
  muted?: boolean;
  /** Short status next to the first cell on screen (VAT credit: "in your favour"). */
  badge?: string;
}

export interface Section {
  title?: string;
  columns: Column[];
  rows: Row[];
}

export interface ReportModel {
  kind: ReportKind;
  sections: Section[];
  /** Nothing happened in the period: the page shows the empty state instead of zero rows. */
  empty: boolean;
}

export const text = (v: string): Cell => ({ k: 'text', v });
export const date = (v: string): Cell => ({ k: 'date', v });
export const money = (v: number, abs = false): Cell =>
  abs ? { k: 'money', v, abs } : { k: 'money', v };
export const int = (v: number): Cell => ({ k: 'int', v });
export const pct = (bp: number): Cell => ({ k: 'pct', v: bp });
