import { Link } from 'react-router';
import { Amount } from '../../components/ui/Amount';
import { formatHalalas } from '@diyaf/shared';
import type { Cell, Column, Row } from './model';

/** Basis points → "12.34 %" (integer math through the shared formatter: 1234 bp = 12.34). */
export function formatPercent(bp: number): string {
  return `${formatHalalas(bp, { locale: 'en' })}%`;
}

/** One cell's content, shared by the screen table and the A4 print. */
export function CellView({ cell }: { cell: Cell }) {
  switch (cell.k) {
    case 'money':
      // Loss/credit rows show the magnitude; other negatives use accounting parentheses.
      if (cell.abs) return <Amount halalas={Math.abs(cell.v)} />;
      if (cell.v < 0) {
        return (
          <bdi dir="ltr" className="whitespace-nowrap">
            (<Amount halalas={-cell.v} />)
          </bdi>
        );
      }
      return <Amount halalas={cell.v} />;
    case 'int':
      return (
        <bdi dir="ltr" className="tabular-nums">
          {cell.v}
        </bdi>
      );
    case 'pct':
      return (
        <bdi dir="ltr" className="tabular-nums">
          {formatPercent(cell.v)}
        </bdi>
      );
    case 'date':
      return (
        <bdi dir="ltr" className="tabular-nums">
          {cell.v}
        </bdi>
      );
    default:
      return <>{cell.v}</>;
  }
}

/** Cell content for a row; entry-level cells are blanked on the continuation lines of a group. */
export function rowCells(
  columns: readonly Column[],
  row: Row,
  prev: Row | undefined,
): { column: Column; cell: Cell | null }[] {
  const continuation = row.group !== undefined && prev?.group === row.group;
  return columns.map((column, i) => ({
    column,
    cell: continuation && column.entryLevel ? null : (row.cells[i] ?? null),
  }));
}

export function CellContent({
  cell,
  href,
  linked,
}: {
  cell: Cell | null;
  href?: string;
  linked: boolean;
}) {
  if (!cell) return null;
  const body = <CellView cell={cell} />;
  return linked && href ? (
    <Link
      to={href}
      className="font-medium text-primary underline-offset-4 active:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
    >
      {body}
    </Link>
  ) : (
    body
  );
}
