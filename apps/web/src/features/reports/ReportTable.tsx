import { Badge } from '../../components/ui/Badge';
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
          <Table stickyHeader stickyFirstColumn>
            <thead>
              <tr>
                {s.columns.map((c) => (
                  <Th
                    key={c.key}
                    align={c.numeric ? 'end' : 'start'}
                    className={c.nowrap ? 'whitespace-nowrap' : 'min-w-40'}
                  >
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
                      r.muted ? 'text-ink-soft' : ''
                    } ${r.tone === 'danger' ? 'text-danger' : ''} ${
                      groupStart && ri > 0 ? '[&>td]:border-t-2 [&>td]:border-t-line' : ''
                    }`}
                  >
                    {rowCells(s.columns, r, prev).map(({ column, cell }, ci) => (
                      <Td
                        key={column.key}
                        align={column.numeric ? 'end' : 'start'}
                        className={column.nowrap ? 'whitespace-nowrap' : 'min-w-40'}
                      >
                        <CellContent cell={cell} href={r.href} linked={column.link === true} />
                        {ci === 0 && r.badge && (
                          <span className="ms-3 align-middle">
                            <Badge tone="green">{r.badge}</Badge>
                          </span>
                        )}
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
