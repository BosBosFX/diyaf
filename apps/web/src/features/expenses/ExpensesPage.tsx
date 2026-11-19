import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { PAID_FROM, type ExpenseDto } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { errorMessage } from '../../lib/errors';
import { LoadState, DeleteDialog, useDeleteFlow } from '../admin/shared';
import { BranchSelect, effectiveBranch } from '../reports/BranchSelect';
import { rangeError } from '../reports/dates';
import { useReportsMeta } from '../reports/data';
import { ExpenseForm } from './ExpenseForm';
import { useDeleteExpense, useExpenseCategories, useExpenses } from './data';

export function ExpensesPage() {
  const { t, i18n } = useTranslation();
  const meta = useReportsMeta();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const branch = params.get('branchId') ?? '';
  const accountId = params.get('accountId') ?? '';
  const paidFrom = params.get('paidFrom') ?? '';
  const set = (key: string, value: string) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );

  const categories = useExpenseCategories();
  const rangeIssue = from && to ? rangeError(from, to) : null;
  const q = useExpenses(
    {
      from: from || undefined,
      to: to || undefined,
      branchId: meta.data ? effectiveBranch(meta.data, branch) : undefined,
      accountId: accountId || undefined,
      paidFrom: paidFrom || undefined,
    },
    meta.data !== undefined && rangeIssue === null,
  );
  const del = useDeleteFlow<ExpenseDto>(useDeleteExpense(), t('expenses.deleted'));
  const name = (x: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? x.nameAr : x.nameEn;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const summary = q.data?.pages[0]?.summary;
  const filtered = Boolean(from || to || accountId || paidFrom || branch);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title={t('expenses.title')}
        subtitle={t('expenses.subtitle')}
        actions={
          <Button disabled={!meta.data} onClick={() => setCreating(true)}>
            {t('expenses.new')}
          </Button>
        }
      />
      <div className="mb-4 grid gap-4 rounded-3xl border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <Input
          id="exp-from"
          type="date"
          dir="ltr"
          label={t('reports.from')}
          value={from}
          onChange={(e) => set('from', e.target.value)}
        />
        <Input
          id="exp-to"
          type="date"
          dir="ltr"
          label={t('reports.to')}
          value={to}
          error={rangeIssue ? t(`reports.errors.${rangeIssue}`) : null}
          onChange={(e) => set('to', e.target.value)}
        />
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
        {meta.data && (
          <BranchSelect
            id="exp-f-branch"
            meta={meta.data}
            value={branch}
            onChange={(v) => set('branchId', v)}
          />
        )}
      </div>

      {meta.error && <Alert>{errorMessage(t, meta.error)}</Alert>}
      {meta.data && rangeIssue === null && (
        <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      )}

      {summary && (
        <div className="mb-4 grid gap-4 sm:grid-cols-4" data-testid="expense-summary">
          {(
            [
              ['count', null],
              ['net', summary.netAmount],
              ['vat', summary.vatAmount],
              ['total', summary.total],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-3xl border border-line bg-white p-4">
              <div className="text-sm text-ink-soft">{t(`expenses.summary.${k}`)}</div>
              <div className="text-2xl font-bold text-primary">
                {v === null ? (
                  <bdi dir="ltr" className="tabular-nums">
                    {summary.count}
                  </bdi>
                ) : (
                  <Amount halalas={v} />
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {q.data && items.length === 0 && (
        <EmptyState
          title={t(filtered ? 'expenses.emptyFilteredTitle' : 'expenses.emptyTitle')}
          body={t(filtered ? 'expenses.emptyFilteredBody' : 'expenses.emptyBody')}
          action={
            filtered ? undefined : (
              <Button onClick={() => setCreating(true)}>{t('expenses.new')}</Button>
            )
          }
        />
      )}

      {items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>{t('expenses.date')}</Th>
                <Th>{t('expenses.category')}</Th>
                <Th>{t('expenses.description')}</Th>
                <Th>{t('expenses.paidFrom')}</Th>
                <Th className="text-end">{t('expenses.vat')}</Th>
                <Th className="text-end">{t('expenses.total')}</Th>
                <Th>
                  <span className="sr-only">{t('common.actions')}</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <Tr key={e.id}>
                  <Td className="whitespace-nowrap">
                    <bdi dir="ltr" className="tabular-nums">
                      {e.expenseDate}
                    </bdi>
                  </Td>
                  <Td>{name(e.account)}</Td>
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
                  <Td className="whitespace-nowrap text-end">
                    <Amount halalas={e.vatAmount} />
                  </Td>
                  <Td className="whitespace-nowrap text-end font-medium">
                    <Amount halalas={e.total} />
                  </Td>
                  <Td className="text-end">
                    <Button
                      variant="ghost"
                      className="px-4 text-danger active:bg-danger/10"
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
