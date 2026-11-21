import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { DateTime } from '../components/ui/DateTime';
import { CellContent, rowCells } from '../features/reports/cells';
import type { ReportModel } from '../features/reports/model';

export interface A4Header {
  tenantName: string;
  title: string;
  /** Report period, business dates 'YYYY-MM-DD'. */
  from: string;
  to: string;
  branch: string;
  /** ISO instant. */
  generatedAt: string;
  /** Extra status line, e.g. the trial balance "balanced" flag. */
  note?: string;
}

/*
 * A4 report layout. Pure rendering of a ReportModel (no math), in the CURRENT UI language, black
 * on white. The thead repeats on every page and rows never split (see print/a4.ts CSS). Mounted
 * as a portal on <body> so the on-screen app can be hidden while printing.
 */
export function A4Report({ model, header }: { model: ReportModel; header: A4Header }) {
  const { t, i18n } = useTranslation();
  const multi = model.sections.length > 1;
  return createPortal(
    <div
      id="report-print"
      data-testid="a4-report"
      dir={i18n.dir()}
      className="bg-white text-[10pt] leading-snug text-black"
    >
      <header className="mb-4 border-b border-black pb-2">
        <div className="text-[11pt] font-bold">{header.tenantName}</div>
        <h1 className="text-[16pt] font-bold">{header.title}</h1>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-[9pt]">
          <dt className="font-bold">{t('reports.print.range')}</dt>
          <dd>
            {t('reports.print.rangeFrom')} <DateTime date={header.from} kind="date" />{' '}
            {t('reports.print.rangeTo')} <DateTime date={header.to} kind="date" />
          </dd>
          <dt className="font-bold">{t('reports.print.branch')}</dt>
          <dd>{header.branch}</dd>
          <dt className="font-bold">{t('reports.print.generatedAt')}</dt>
          <dd>
            <DateTime iso={header.generatedAt} />
          </dd>
        </dl>
        {header.note && <p className="mt-1 text-[9pt] font-bold">{header.note}</p>}
      </header>
      {model.sections.map((s, si) => (
        <section key={si} className={multi ? 'mb-4' : ''}>
          {s.title && <h2 className="mb-1 text-[11pt] font-bold">{s.title}</h2>}
          <table className="w-full border-collapse text-start">
            <thead>
              <tr>
                {s.columns.map((c) => (
                  <th
                    key={c.key}
                    className={`border-b border-black px-1 py-1 text-[9pt] font-bold ${
                      c.numeric ? 'text-end' : 'text-start'
                    } ${c.nowrap ? 'whitespace-nowrap' : ''}`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r, ri) => (
                <tr
                  key={ri}
                  className={
                    r.strong ? 'border-t border-black font-bold' : 'border-b border-black/20'
                  }
                >
                  {rowCells(s.columns, r, s.rows[ri - 1]).map(({ column, cell }, ci) => (
                    <td
                      key={column.key}
                      className={`px-1 py-0.5 align-top ${
                        column.numeric ? 'text-end' : 'text-start'
                      } ${column.nowrap ? 'whitespace-nowrap' : ''}`}
                    >
                      <CellContent cell={cell} linked={false} />
                      {ci === 0 && r.badge && <span className="ms-2">({r.badge})</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>,
    document.body,
  );
}
