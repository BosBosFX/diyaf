import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { DashboardSummary } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { CurrencySign } from '../../components/ui/CurrencySign';
import { EmptyState } from '../../components/ui/EmptyState';
import { KpiTile } from '../../components/ui/KpiTile';
import { PageHeader } from '../../components/ui/PageHeader';
import { useBreakpoint } from '../../lib/breakpoints';
import { formatLongBusinessDate } from '../../lib/format';
import { useBranchScope } from '../../lib/branch-scope';
import { LoadState } from '../admin/shared';
import { useDashboardSummary } from './data';
import { InsightCard } from './InsightCard';

const Num = ({ n }: { n: number }) => (
  <bdi dir="ltr" className="tabular-nums">
    {n}
  </bdi>
);

/**
 * 7 bars, newest last in reading order. Pure CSS: heights are scaled to the busiest day inside a
 * dedicated bar area, so the tallest bar never runs into its amount label. Figures show the number
 * only (the section heading states the currency), which keeps seven columns readable on a tablet.
 */
function Trend({ trend }: { trend: DashboardSummary['trend'] }) {
  const { t, i18n } = useTranslation();
  const max = Math.max(1, ...trend.map((d) => d.netSales));
  const weekday = (d: string) =>
    new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
      weekday: 'short',
      timeZone: 'UTC',
    }).format(new Date(`${d}T00:00:00Z`));
  if (useBreakpoint() === 'phone') {
    return (
      <ol aria-label={t('dashboard.trend')} className="flex flex-col" data-testid="trend">
        {trend.map((d, i) => {
          const last = i === trend.length - 1;
          const pct = Math.round((Math.max(0, d.netSales) / max) * 100);
          return (
            <li
              key={d.businessDate}
              className="grid min-h-10 grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3"
            >
              <span className="text-sm text-ink">{weekday(d.businessDate)}</span>
              <div className="h-3 rounded-full bg-ivory">
                <div
                  role="img"
                  aria-label={`${d.businessDate}: ${d.orders}`}
                  className={`h-3 rounded-full ${last ? 'bg-primary' : 'bg-sand'}`}
                  style={{ width: `${Math.max(pct, 2)}%` }}
                />
              </div>
              <span
                className={`text-sm tabular-nums ${last ? 'font-bold text-primary' : 'text-ink-soft'}`}
              >
                <Amount halalas={d.netSales} currency={false} />
              </span>
            </li>
          );
        })}
      </ol>
    );
  }
  return (
    <ol
      aria-label={t('dashboard.trend')}
      className="flex h-64 items-stretch gap-2 sm:gap-4"
      data-testid="trend"
    >
      {trend.map((d, i) => {
        const last = i === trend.length - 1;
        const pct = Math.round((Math.max(0, d.netSales) / max) * 100);
        return (
          <li
            key={d.businessDate}
            className="flex h-full min-w-0 flex-1 flex-col justify-end gap-1"
          >
            <div className="min-h-0 flex-1 pt-6">
              <div className="relative h-full">
                <div
                  className="absolute inset-x-0 text-center text-sm text-ink-soft"
                  style={{ bottom: `calc(${Math.max(pct, 2)}% + 4px)` }}
                >
                  <Amount halalas={d.netSales} currency={false} />
                </div>
                <div
                  role="img"
                  aria-label={`${d.businessDate}: ${d.orders}`}
                  className={`absolute inset-x-0 bottom-0 rounded-t-xl ${last ? 'bg-primary' : 'bg-sand'}`}
                  style={{ height: `${Math.max(pct, 2)}%` }}
                />
              </div>
            </div>
            <div className="text-center text-sm text-ink">{weekday(d.businessDate)}</div>
          </li>
        );
      })}
    </ol>
  );
}

/** Today per branch (consolidated view only, #152): one card per live branch. */
function ByBranch({ rows }: { rows: NonNullable<DashboardSummary['byBranch']> }) {
  const { t, i18n } = useTranslation();
  const name = (x: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? x.nameAr : x.nameEn;
  return (
    <section
      data-testid="by-branch"
      className="min-w-0 rounded-3xl border border-line bg-white p-4 sm:p-5"
    >
      <h2 className="mb-4 text-xl font-bold text-ink">{t('dashboard.byBranch')}</h2>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2 lg:grid-cols-3">
        {rows.map((b) => (
          <li key={b.id} className="min-w-0 rounded-2xl bg-ivory p-4">
            <div className="truncate text-lg font-bold text-primary">{name(b)}</div>
            <div className="mt-1 text-2xl font-bold text-ink">
              <Amount halalas={b.netSales} />
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4 text-sm text-ink-soft">
              <span>
                {t('dashboard.orders')}: <Num n={b.orders} />
              </span>
              <span>
                {t('dashboard.openShifts')}: <Num n={b.openShifts} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const scope = useBranchScope();
  const q = useDashboardSummary(scope);
  const name = (x: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? x.nameAr : x.nameEn;

  return (
    <div>
      <PageHeader
        title={t('dashboard.title')}
        subtitle={
          q.data
            ? t('dashboard.subtitle', {
                date: formatLongBusinessDate(q.data.businessDate, i18n.language),
                branch: q.data.branch ? name(q.data.branch) : t('reports.allBranches'),
              })
            : undefined
        }
      />
      <div className="mb-3 empty:hidden sm:mb-4">
        <InsightCard scope={scope} />
      </div>
      <LoadState
        isPending={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        skeleton="kpis"
      />
      {q.data && (
        <div className="flex flex-col gap-3 sm:gap-4">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <KpiTile
              label={t('dashboard.todaySales')}
              hint={
                <>
                  {t('dashboard.yesterday')}: <Amount halalas={q.data.yesterday.netSales} />
                </>
              }
            >
              <Amount halalas={q.data.today.netSales} />
            </KpiTile>
            <KpiTile
              label={t('dashboard.orders')}
              hint={
                <>
                  {t('dashboard.yesterday')}: <Num n={q.data.yesterday.orders} />
                </>
              }
            >
              <Num n={q.data.today.orders} />
            </KpiTile>
            <KpiTile label={t('dashboard.averageTicket')}>
              <Amount halalas={q.data.today.averageTicket} />
            </KpiTile>
            <KpiTile label={t('dashboard.openShifts')}>
              <Num n={q.data.openShifts} />
            </KpiTile>
          </div>

          {scope.kind === 'all' && (q.data.byBranch?.length ?? 0) >= 2 && (
            <ByBranch rows={q.data.byBranch ?? []} />
          )}

          <div className="grid gap-3 sm:gap-4 lg:grid-cols-4">
            <section className="min-w-0 rounded-3xl border border-line bg-white p-4 sm:p-5 lg:col-span-2">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h2 className="flex flex-wrap items-baseline gap-2 text-xl font-bold text-ink">
                  {t('dashboard.trend')}
                  <span className="text-base font-normal text-ink-soft">
                    {t('dashboard.trendUnit')} · <CurrencySign />
                  </span>
                </h2>
                <Link
                  to="/admin/reports"
                  className="inline-flex min-h-12 items-center rounded-2xl px-2 font-medium text-primary active:bg-primary-soft"
                >
                  {t('dashboard.viewReports')}
                </Link>
              </div>
              <Trend trend={q.data.trend} />
            </section>
            <section className="flex min-w-0 flex-col rounded-3xl border border-line bg-white p-4 sm:p-5 lg:col-span-2">
              <h2 className="mb-4 text-xl font-bold text-ink">{t('dashboard.topItems')}</h2>
              {q.data.topItems.length === 0 ? (
                <EmptyState fill title={t('dashboard.noSales')} />
              ) : (
                <ol className="flex flex-col divide-y divide-line">
                  {q.data.topItems.map((i, idx) => (
                    <li key={i.itemId} className="flex min-h-12 items-center gap-3 py-2">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-bold text-primary">
                        <Num n={idx + 1} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{name(i)}</span>
                      <span className="text-sm text-ink-soft">
                        ×<Num n={i.qty} />
                      </span>
                      <Amount halalas={i.total} className="font-medium" />
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
