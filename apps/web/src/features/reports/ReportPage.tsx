import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  JOURNAL_SOURCE_TYPES,
  REPORT_KINDS,
  REPORT_KIND_ROLES,
  type ReportKind,
  type ReportsMeta,
} from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { DateRangeFilter } from '../../components/ui/DateRangeFilter';
import { Icon } from '../../components/ui/icons';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { errorMessage } from '../../lib/errors';
import { useAuthStore } from '../../stores/auth-store';
import { useA4PrintStyle } from '../../print/a4';
import { LoadSkeleton, LoadState } from '../admin/shared';
import { BranchSelect, effectiveBranch } from './BranchSelect';
import { buildReportModel } from './columns';
import { defaultRange, rangeError } from './dates';
import {
  fetchAllJournal,
  useAccounts,
  useJournal,
  useReport,
  useReportsMeta,
  type JournalFilters,
} from './data';
import { ReportDisplay } from './ReportDisplay';
import type { ReportModel } from './model';

const isKind = (v: string | undefined): v is ReportKind =>
  (REPORT_KINDS as readonly string[]).includes(v ?? '');

/**
 * /admin/reports/:report?from&to&branchId[&sourceType&accountId]. Unknown kinds, and kinds the
 * role may not read (a manager never sees journal / trial balance / P&L, decision #110), go
 * back to the report list.
 */
export function ReportPage() {
  const { report } = useParams();
  const role = useAuthStore((s) => s.user?.role);
  if (!isKind(report) || !role || !REPORT_KIND_ROLES[report].includes(role)) {
    return <Navigate to="/admin/reports" replace />;
  }
  return <ReportScreen kind={report} />;
}

function ReportScreen({ kind }: { kind: ReportKind }) {
  const { t } = useTranslation();
  const meta = useReportsMeta();
  useA4PrintStyle();
  return (
    <div>
      <Link
        to="/admin/reports"
        className="-ms-2 mb-1 inline-flex min-h-12 items-center gap-1 rounded-2xl px-2 text-base font-medium text-primary focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft print:hidden"
      >
        <Icon name="back" className="size-5" />
        {t('reports.title')}
      </Link>
      <PageHeader
        title={t(`reports.kinds.${kind}.title`)}
        subtitle={t(`reports.kinds.${kind}.desc`)}
      />
      {meta.data ? (
        <ReportFilters kind={kind} meta={meta.data} />
      ) : (
        <LoadState
          isPending={meta.isPending}
          error={meta.error}
          onRetry={() => void meta.refetch()}
        />
      )}
    </div>
  );
}

function ReportFilters({ kind, meta }: { kind: ReportKind; meta: ReportsMeta }) {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const defaults = defaultRange(meta.today);
  const from = params.get('from') ?? defaults.from;
  const to = params.get('to') ?? defaults.to;
  const branchParam = params.get('branchId') ?? '';
  const sourceType = params.get('sourceType') ?? '';
  const accountId = params.get('accountId') ?? '';
  const set = (key: string, value: string) =>
    setParams(
      (p) => {
        p.set('from', from);
        p.set('to', to);
        p.set(key, value);
        if (!value) p.delete(key);
        return p;
      },
      { replace: true },
    );

  const setRange = (r: { from: string; to: string }) =>
    setParams(
      (p) => {
        p.set('from', r.from);
        p.set('to', r.to);
        return p;
      },
      { replace: true },
    );

  const rangeIssue = rangeError(from, to);
  const query: JournalFilters = {
    from,
    to,
    branchId: effectiveBranch(meta, branchParam),
    ...(kind === 'journal'
      ? { sourceType: sourceType || undefined, accountId: accountId || undefined }
      : {}),
  };
  const accounts = useAccounts({ postable: true });
  const name = (a: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? a.nameAr : a.nameEn;

  return (
    <>
      <div className="mb-4 flex flex-col gap-4 rounded-3xl border border-line bg-white p-4">
        <DateRangeFilter
          from={from}
          to={to}
          today={meta.today}
          onChange={setRange}
          fromLabel={t('reports.from')}
          toLabel={t('reports.to')}
        />
        {rangeIssue && <Alert>{t(`reports.errors.${rangeIssue}`)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <BranchSelect
            id="rep-branch"
            meta={meta}
            value={branchParam}
            onChange={(v) => set('branchId', v)}
          />
          {kind === 'journal' && (
            <>
              <Select
                id="rep-source"
                label={t('reports.sourceType')}
                value={sourceType}
                onChange={(e) => set('sourceType', e.target.value)}
              >
                <option value="">{t('reports.allSources')}</option>
                {JOURNAL_SOURCE_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {t(`reports.sourceTypes.${s}`)}
                  </option>
                ))}
              </Select>
              <Select
                id="rep-account"
                label={t('reports.account')}
                value={accountId}
                onChange={(e) => set('accountId', e.target.value)}
              >
                <option value="">{t('reports.allAccounts')}</option>
                {accountId && !accounts.data?.some((a) => a.id === accountId) && (
                  <option value={accountId}>{accountId.slice(0, 8)}</option>
                )}
                {accounts.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {name(a)}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>
      </div>
      {rangeIssue ? null : kind === 'journal' ? (
        <JournalBody query={query} />
      ) : (
        <StandardBody kind={kind} query={query} />
      )}
    </>
  );
}

function useModelCtx() {
  const { t, i18n } = useTranslation();
  const role = useAuthStore((s) => s.user?.role);
  return { t, lang: i18n.language, linkJournal: role === 'owner' || role === 'admin' };
}

function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Alert
      action={
        <Button variant="outline" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      }
    >
      {errorMessage(t, error)}
    </Alert>
  );
}

function StandardBody({
  kind,
  query,
}: {
  kind: Exclude<ReportKind, 'journal'>;
  query: JournalFilters;
}) {
  const { t } = useTranslation();
  const ctx = useModelCtx();
  const q = useReport(kind, query, true);
  if (q.isPending) return <LoadSkeleton />;
  if (q.error) return <Failure error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  const model = buildReportModel(kind, data, ctx);
  return (
    <ReportDisplay
      model={model}
      header={data.header}
      title={t(`reports.kinds.${kind}.title`)}
      balance={
        'balanced' in data
          ? {
              balanced: (data as { balanced: boolean }).balanced,
              debit: (data as { totals: { debit: number } }).totals.debit,
              credit: (data as { totals: { credit: number } }).totals.credit,
            }
          : undefined
      }
    />
  );
}

function JournalBody({ query }: { query: JournalFilters }) {
  const { t } = useTranslation();
  const ctx = useModelCtx();
  const q = useJournal(query, true);
  if (q.isPending) return <LoadSkeleton />;
  if (q.error) return <Failure error={q.error} onRetry={() => void q.refetch()} />;
  const pages = q.data.pages;
  const first = pages[0];
  if (!first) return null;
  const loaded = {
    ...first,
    items: pages.flatMap((p) => p.items),
    nextCursor: pages[pages.length - 1]?.nextCursor ?? null,
  };
  const model: ReportModel = buildReportModel('journal', loaded, ctx);
  return (
    <ReportDisplay
      model={model}
      header={first.header}
      title={t('reports.kinds.journal.title')}
      getFullModel={async () => buildReportModel('journal', await fetchAllJournal(query), ctx)}
      footer={
        <div className="mt-4 flex flex-col items-center gap-2">
          <p className="text-ink-soft">
            {t('reports.journalShown', {
              shown: loaded.items.length,
              total: first.totals.entryCount,
            })}
          </p>
          {q.hasNextPage && (
            <Button
              variant="secondary"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? t('app.loading') : t('reports.loadMore')}
            </Button>
          )}
        </div>
      }
    />
  );
}
