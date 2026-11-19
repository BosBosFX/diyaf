import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { CellContent, rowCells } from './cells';
import type { ReportModel } from './model';

/** Screen table for a report model: one table per section, strong rows for totals. */
export function ReportTable({ model }: { model: ReportModel }) {
  return (
    <div className="flex flex-col gap-6">
      {model.sections.map((s, si) => (
        <section key={si} aria-label={s.title}>
          {s.title && <h2 className="mb-2 text-xl font-bold text-ink">{s.title}</h2>}
          <Table>
            <thead>
              <tr>
                {s.columns.map((c) => (
                  <Th key={c.key} className={`whitespace-nowrap ${c.numeric ? 'text-end' : ''}`}>
                    {c.label}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r, ri) => {
                const prev = s.rows[ri - 1];
                const groupStart = r.group !== undefined && prev?.group !== r.group;
                return (
                  <Tr
                    key={ri}
                    className={`${r.strong ? 'bg-primary-soft/50 font-bold' : ''} ${
                      groupStart && ri > 0 ? '[&>td]:border-t-2 [&>td]:border-t-line' : ''
                    }`}
                  >
                    {rowCells(s.columns, r, prev).map(({ column, cell }) => (
                      <Td
                        key={column.key}
                        className={column.numeric ? 'whitespace-nowrap text-end' : ''}
                      >
                        <CellContent cell={cell} href={r.href} linked={column.link === true} />
                      </Td>
                    ))}
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </section>
      ))}
    </div>
  );
}
