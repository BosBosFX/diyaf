import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpeningBalanceEntryDto, OpeningBalanceState } from '@diyaf/shared';
import { FormLayout } from '../../components/layout/FormLayout';
import { Alert } from '../../components/ui/Alert';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Card, PageHeader } from '../../components/ui/PageHeader';
import { useBranchScope, useBranches, singleBranchParam } from '../../lib/branch-scope';
import { formatBusinessDate } from '../../lib/format';
import { ChooseBranch } from '../admin/ChooseBranch';
import { LoadState, useName } from '../admin/shared';
import { useOpeningBalances } from './data';
import { OpeningBalanceForm } from './OpeningBalanceForm';

/**
 * Opening balances of ONE branch (ARCHITECTURE §20.5, #161, #162). Owner/admin.
 * Before the branch's first sale the form is always open (free edit). After it, the entry is
 * read-only and a "Correct" action opens the same form with a required reason and a fixed date.
 * An inactive branch is read-only. Reversed earlier entries are listed as history.
 */
export function OpeningBalancesPage() {
  const { t } = useTranslation();
  const scope = useBranchScope();
  const branchId = singleBranchParam(scope);
  const q = useOpeningBalances(branchId);
  const branches = useBranches();
  const nameOf = useName();
  const branch = branches.data?.find((b) => b.id === branchId);
  const [correcting, setCorrecting] = useState(false);
  const [stale, setStale] = useState(false);

  return (
    <FormLayout kind="full">
      <PageHeader
        title={t('openingBalances.title')}
        subtitle={
          branch
            ? t('openingBalances.subtitleBranch', { branch: nameOf(branch) })
            : t('openingBalances.subtitle')
        }
      />
      {branchId === null ? (
        <ChooseBranch hint={t('openingBalances.chooseHint')} />
      ) : (
        <>
          <LoadState
            isPending={q.isPending}
            error={q.error}
            skeleton="form"
            onRetry={() => void q.refetch()}
          />
          {stale && (
            <div className="mb-4">
              <Alert tone="warn">{t('openingBalances.errors.stale')}</Alert>
            </div>
          )}
          {q.data && (
            <Body
              state={q.data}
              inactive={branch ? !branch.isActive : false}
              correcting={correcting}
              setCorrecting={setCorrecting}
              onStale={() => {
                setStale(true);
                setCorrecting(false);
                void q.refetch();
              }}
              onSaved={() => {
                setStale(false);
                setCorrecting(false);
              }}
            />
          )}
        </>
      )}
    </FormLayout>
  );
}

function Body({
  state,
  inactive,
  correcting,
  setCorrecting,
  onStale,
  onSaved,
}: {
  state: OpeningBalanceState;
  inactive: boolean;
  correcting: boolean;
  setCorrecting: (v: boolean) => void;
  onStale: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const editing = !inactive && (!state.locked || correcting);
  return (
    <div className="flex flex-col gap-4">
      {inactive && <Alert tone="warn">{t('openingBalances.inactiveNote')}</Alert>}
      {editing ? (
        <OpeningBalanceForm
          key={state.current?.entryId ?? 'none'}
          state={state}
          onStale={onStale}
          onSaved={onSaved}
          onCancel={state.locked ? () => setCorrecting(false) : undefined}
        />
      ) : (
        <>
          {state.current ? (
            <EntryView entry={state.current} locked={state.locked} />
          ) : (
            <EmptyState
              title={t('openingBalances.noneTitle')}
              body={t(state.locked ? 'openingBalances.noneLockedBody' : 'openingBalances.noneBody')}
            />
          )}
          {!inactive && state.locked && (
            <div>
              <Button onClick={() => setCorrecting(true)}>{t('openingBalances.correct')}</Button>
            </div>
          )}
        </>
      )}
      {state.history.length > 0 && <History items={state.history} />}
    </div>
  );
}

function EntryView({ entry, locked }: { entry: OpeningBalanceEntryDto; locked: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'ar';
  const nameOf = (a: { nameAr: string; nameEn: string }) => (lang === 'ar' ? a.nameAr : a.nameEn);
  const eq = Math.max(entry.equity.debit, entry.equity.credit);
  return (
    <Card title={t('openingBalances.current')}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-ink-soft">
        <span>
          {t('openingBalances.date')}: {formatBusinessDate(entry.entryDate, lang)}
        </span>
        {locked && <Badge tone="sand">{t('openingBalances.lockedBadge')}</Badge>}
      </div>
      {entry.memo && (
        <p className="mb-3 text-base">
          {t('openingBalances.memo')}: {entry.memo}
        </p>
      )}
      <ul data-testid="ob-lines" className="flex flex-col divide-y divide-line">
        {entry.lines.map((l) => (
          <li key={l.accountId} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="min-w-0 flex-1 basis-48 text-lg">
              <bdi dir="ltr" className="me-2 font-bold text-primary">
                {l.code}
              </bdi>
              {nameOf(l)}
            </span>
            <span className="flex items-center gap-2">
              <Badge tone="gray">{t(`openingBalances.${l.debit > 0 ? 'debit' : 'credit'}`)}</Badge>
              <Amount halalas={l.debit > 0 ? l.debit : l.credit} />
            </span>
          </li>
        ))}
        <li className="flex flex-wrap items-center justify-between gap-2 py-3 font-medium">
          <span>{t('openingBalances.capital')}</span>
          <span className="flex items-center gap-2">
            <Badge tone="gray">
              {t(`openingBalances.${entry.equity.debit > 0 ? 'debit' : 'credit'}`)}
            </Badge>
            <Amount halalas={eq} />
          </span>
        </li>
      </ul>
      <div className="mt-3 flex items-center justify-between border-t border-line pt-3 font-bold">
        <span>{t('openingBalances.entryTotal')}</span>
        <Amount halalas={entry.total} />
      </div>
    </Card>
  );
}

function History({ items }: { items: OpeningBalanceState['history'] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'ar';
  return (
    <Card title={t('openingBalances.history')}>
      <ul className="flex flex-col divide-y divide-line">
        {items.map((h) => (
          <li key={h.entryId} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="min-w-0 flex-1 basis-48">
              {formatBusinessDate(h.entryDate, lang)}
              {h.memo ? ` · ${h.memo}` : ''}
            </span>
            <Amount halalas={h.total} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
