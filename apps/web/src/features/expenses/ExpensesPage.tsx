import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { PAID_FROM, type ExpenseDto } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { KpiTile } from '../../components/ui/KpiTile';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { DateRangeFilter } from '../../components/ui/DateRangeFilter';
import { DateTime } from '../../components/ui/DateTime';
import { ListCard, ListCards } from '../../components/ui/ListCard';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { useBreakpoint } from '../../lib/breakpoints';
import {
  listBranchParam,
  useBranchScope,
  useBranches,
  useShowBranchColumn,
} from '../../lib/branch-scope';
import { errorMessage } from '../../lib/errors';
import { LoadState, DeleteDialog, useDeleteFlow } from '../admin/shared';
import { defaultRange, rangeError } from '../reports/dates';
import { useReportsMeta } from '../reports/data';
import { ExpenseForm } from './ExpenseForm';
import { useDeleteExpense, useExpenseCategories, useExpenses } from './data';

export function ExpensesPage() {
  const { t, i18n } = useTranslation();
  const meta = useReportsMeta();
  const phone = useBreakpoint() === 'phone';
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  // The list opens on "this month" (like the reports) so the date filter always shows a real range.
  const defaults = meta.data ? defaultRange(meta.data.today) : { from: '', to: '' };
  const from = params.get('from') ?? defaults.from;
  const to = params.get('to') ?? defaults.to;
  const scope = useBranchScope();
  const showBranch = useShowBranchColumn();
  const branches = useBranches();
  const accountId = params.get('accountId') ?? '';
  const paidFrom = params.get('paidFrom') ?? '';
  const setRange = (r: { from: string; to: string }) =>
    setParams(
      (p) => {
        p.set('from', r.from);
        p.set('to', r.to);
        return p;
      },
      { replace: true },
    );
  const set = (key: string, value: string) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );

  const clearFilters = () => setParams(new URLSearchParams(), { replace: true });

  const categories = useExpenseCategories();
  const rangeIssue = from && to ? rangeError(from, to) : null;
  const q = useExpenses(
    {
      from: from || undefined,
      to: to || undefined,
      branchId: listBranchParam(scope),
      accountId: accountId || undefined,
      paidFrom: paidFrom || undefined,
    },
    meta.data !== undefined && rangeIssue === null,
  );
  const del = useDeleteFlow<ExpenseDto>(useDeleteExpense(), 'expenses.deleted');
  const name = (x: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? x.nameAr : x.nameEn;
  const branchName = (id: string) => {
    const b = branches.data?.find((x) => x.id === id);
    return b ? name(b) : '—';
  };
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const summary = q.data?.pages[0]?.summary;
  const filtered = Boolean(params.get('from') || params.get('to') || accountId || paidFrom);

  return (
    <div>
      <PageHeader
        title={t('expenses.title')}
        subtitle={t('expenses.subtitle')}
        primaryAction={{
          label: t('expenses.new'),
          disabled: !meta.data,
          onClick: () => setCreating(true),
          hideOnPhone: !!q.data && items.length === 0 && !filtered,
        }}
      />
      <div className="mb-4 flex flex-col gap-4 rounded-3xl border border-line bg-white p-4">
        {meta.data && (
          <DateRangeFilter
            from={from}
            to={to}
            today={meta.data.today}
            onChange={setRange}
            fromLabel={t('reports.from')}
            toLabel={t('reports.to')}
          />
        )}
        {rangeIssue && <Alert>{t(`reports.errors.${rangeIssue}`)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select
            id="exp-f-category"
            label={t('expenses.category')}
            value={accountId}
            onChange={(e) => set('accountId', e.target.value)}
          >
            <option value="">{t('expenses.allCategories')}</option>
            {categories.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {name(a)}
              </option>
            ))}
          </Select>
          <Select
            id="exp-f-paid"
            label={t('expenses.paidFrom')}
            value={paidFrom}
            onChange={(e) => set('paidFrom', e.target.value)}
          >
            <option value="">{t('expenses.allPaid')}</option>
            {PAID_FROM.map((p) => (
              <option key={p} value={p}>
                {t(`expenses.paid.${p}`)}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {meta.error && <Alert>{errorMessage(t, meta.error)}</Alert>}
      {meta.data && rangeIssue === null && (
        <LoadState
          isPending={q.isPending}
          error={q.error}
          onRetry={() => void q.refetch()}
          skeleton={phone ? 'cards' : 'rows'}
        />
      )}

      {summary && (
        <div
          className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
          data-testid="expense-summary"
        >
          {(
            [
              ['count', null],
              ['net', summary.netAmount],
              ['vat', summary.vatAmount],
              ['total', summary.total],
            ] as const
          ).map(([k, v]) => (
            <KpiTile key={k} label={t(`expenses.summary.${k}`)}>
              {v === null ? (
                <bdi dir="ltr" className="tabular-nums">
                  {summary.count}
                </bdi>
              ) : (
                <Amount halalas={v} />
              )}
            </KpiTile>
          ))}
        </div>
      )}

      {q.data && items.length === 0 && (
        <EmptyState
          title={t(filtered ? 'expenses.emptyFilteredTitle' : 'expenses.emptyTitle')}
          body={t(filtered ? 'expenses.emptyFilteredBody' : 'expenses.emptyBody')}
          action={
            filtered ? (
              <Button variant="outline" onClick={clearFilters}>
                {t('common.clearFilters')}
              </Button>
            ) : (
              <Button onClick={() => setCreating(true)}>{t('expenses.new')}</Button>
            )
          }
        />
      )}

      {items.length > 0 && (
        <>
          {phone ? (
            <ListCards ariaLabel={t('expenses.title')}>
              {items.map((e) => (
                <ListCard
                  key={e.id}
                  title={e.description}
                  subtitle={
                    <>
                      <DateTime date={e.expenseDate} kind="date" /> · {name(e.account)}
                      {showBranch && ` · ${branchName(e.branchId)}`}
                      {(e.supplierName || e.reference) &&
                        ` · ${[e.supplierName, e.reference].filter(Boolean).join(' · ')}`}
                    </>
                  }
                  trailing={<Amount halalas={e.total} />}
                  badges={
                    <>
                      <Badge tone={e.paidFrom === 'cash' ? 'sand' : 'green'}>
                        {t(`expenses.paid.${e.paidFrom}`)}
                      </Badge>
                      <span className="text-sm text-ink-soft">
                        {t('expenses.vat')}: <Amount halalas={e.vatAmount} />
                      </span>
                    </>
                  }
                  actions={
                    <>
                      <div className="flex-1" />
                      <Button
                        variant="danger-ghost"
                        aria-label={`${t('common.delete')}: ${e.description}`}
                        onClick={() => del.ask(e)}
                      >
                        {t('common.delete')}
                      </Button>
                    </>
                  }
                />
              ))}
            </ListCards>
          ) : (
            <Table stickyHeader>
              <thead>
                <tr>
                  <Th>{t('expenses.date')}</Th>
                  <Th>{t('expenses.category')}</Th>
                  {showBranch && <Th>{t('expenses.branch')}</Th>}
                  <Th>{t('expenses.description')}</Th>
                  <Th>{t('expenses.paidFrom')}</Th>
                  <Th align="end">{t('expenses.vat')}</Th>
                  <Th align="end">{t('expenses.total')}</Th>
                  <Th>
                    <span className="sr-only">{t('common.actions')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <Tr key={e.id}>
                    <Td className="whitespace-nowrap">
                      <DateTime date={e.expenseDate} kind="date" />
                    </Td>
                    <Td>{name(e.account)}</Td>
                    {showBranch && <Td>{branchName(e.branchId)}</Td>}
                    <Td>
                      <div>{e.description}</div>
                      {(e.supplierName || e.reference) && (
                        <div className="text-sm text-ink-soft">
                          {[e.supplierName, e.reference].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </Td>
                    <Td>
                      <Badge tone={e.paidFrom === 'cash' ? 'sand' : 'green'}>
                        {t(`expenses.paid.${e.paidFrom}`)}
                      </Badge>
                    </Td>
                    <Td align="end">
                      <Amount halalas={e.vatAmount} />
                    </Td>
                    <Td align="end" className="font-medium">
                      <Amount halalas={e.total} />
                    </Td>
                    <Td align="end">
                      <Button
                        variant="danger-ghost"
                        aria-label={`${t('common.delete')}: ${e.description}`}
                        onClick={() => del.ask(e)}
                      >
                        {t('common.delete')}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          {q.hasNextPage && (
            <div className="mt-4 flex justify-center">
              <Button
                variant="secondary"
                disabled={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {q.isFetchingNextPage ? t('app.loading') : t('reports.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}

      {meta.data && creating && (
        <ExpenseForm open meta={meta.data} onClose={() => setCreating(false)} />
      )}
      <DeleteDialog flow={del} title={t('expenses.deleteTitle')} body={t('expenses.deleteBody')} />
    </div>
  );
}
