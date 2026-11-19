import type { ReportKind } from '@diyaf/shared';

/*
 * One neutral table model per report. The on-screen table, the A4 print and the CSV export are all
 * rendered from it (ARCHITECTURE §13.7: "column definitions shared by table, print and CSV"), so
 * the three can never disagree. Money cells carry integer halalas; text is already localized.
 */

export type Cell =
  | { k: 'text'; v: string }
  | { k: 'date'; v: string }
  | { k: 'money'; v: number }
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
}

export interface Row {
  cells: Cell[];
  /** Rows sharing a group belong to one document (journal entry lines). */
  group?: string;
  href?: string;
  /** Totals / sub-totals. */
  strong?: boolean;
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
export const money = (v: number): Cell => ({ k: 'money', v });
export const int = (v: number): Cell => ({ k: 'int', v });
export const pct = (bp: number): Cell => ({ k: 'pct', v: bp });
