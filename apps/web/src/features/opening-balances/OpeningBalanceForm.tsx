import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_OPENING_BALANCE_LINES,
  newId,
  putOpeningBalanceBodySchema,
  summarizeOpeningBalance,
  type OpeningBalanceState,
} from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Amount } from '../../components/ui/Amount';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { MoneyInput } from '../../components/ui/MoneyInput';
import { Select } from '../../components/ui/Select';
import { Card } from '../../components/ui/PageHeader';
import { StickyActionBar } from '../../components/ui/StickyActionBar';
import { ApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/errors';
import { toast } from '../../stores/toast-store';
import { usePutOpeningBalance } from './data';

type Side = 'debit' | 'credit';
interface Row {
  key: string;
  accountId: string;
  amount: number | null;
  side: Side;
}

const newRow = (): Row => ({ key: newId(), accountId: '', amount: null, side: 'debit' });

function initialRows(state: OpeningBalanceState): Row[] {
  const rows = (state.current?.lines ?? []).map((l) => ({
    key: newId(),
    accountId: l.accountId,
    amount: l.debit > 0 ? l.debit : l.credit,
    side: (l.debit > 0 ? 'debit' : 'credit') as Side,
  }));
  return rows.length > 0 ? rows : [newRow()];
}

/** Server issue codes → `openingBalances.issue.<code>`; keyed by field ('entryDate' | 'memo' | 'lines' | 'line:<i>'). */
function serverIssues(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return out;
  const d = err.details as unknown;
  const issues = Array.isArray(d)
    ? d
    : d && typeof d === 'object' && 'issues' in d
      ? ((d as { issues: unknown }).issues as unknown[])
      : [];
  for (const raw of issues) {
    const i = raw as { path?: (string | number)[]; message?: string };
    if (!i.message) continue;
    const p = i.path ?? [];
    const field =
      p[0] === 'lines' && typeof p[1] === 'number' ? `line:${p[1]}` : String(p[0] ?? '_');
    out[field] ??= i.message;
  }
  return out;
}

/**
 * The opening balances form (§20.5). One row per account; side defaults to the account's normal side.
 * The preview is the shared `summarizeOpeningBalance` (the same math as the posting rule), so what
 * is shown is exactly what the server posts, including the balancing "Capital" (opening_equity) leg.
 * Locked branch (it has sold): a correction, the reason is required and the date is fixed.
 * Mount with a `key` that changes with the current entry: a fresh document id per base state.
 */
export function OpeningBalanceForm({
  state,
  onCancel,
  onStale,
  onSaved,
}: {
  state: OpeningBalanceState;
  onCancel?: () => void;
  onSaved?: () => void;
  /** 409 stale_opening_balance: the page refetches and shows the message. */
  onStale: () => void;
}) {
  const { t, i18n } = useTranslation();
  const put = usePutOpeningBalance(state.branchId);
  const [docId] = useState(newId);
  const { locked, current } = state;
  const dateFixed = locked && current !== null;
  const [rows, setRows] = useState<Row[]>(() => initialRows(state));
  const [date, setDate] = useState(current?.entryDate ?? `${state.maxEntryDate.slice(0, 8)}01`);
  const [memo, setMemo] = useState(current?.memo ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  const accounts = state.accounts;
  const lang = i18n.language === 'en' ? 'en' : 'ar';
  const nameOf = (a: { nameAr: string; nameEn: string }) => (lang === 'ar' ? a.nameAr : a.nameEn);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const patch = (key: string, p: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const pickAccount = (key: string, accountId: string) =>
    patch(key, { accountId, side: byId.get(accountId)?.normalSide ?? 'debit' });

  /** Rows that count: an account and an amount > 0. */
  const counted = rows.filter((r) => r.accountId !== '' && (r.amount ?? 0) > 0);
  const lines = counted.map((r) => ({
    accountId: r.accountId,
    debit: r.side === 'debit' ? (r.amount ?? 0) : 0,
    credit: r.side === 'credit' ? (r.amount ?? 0) : 0,
  }));
  const preview = useMemo(() => {
    try {
      return summarizeOpeningBalance(lines);
    } catch {
      return null;
    }
    // `lines` is rebuilt from `rows` every render; `rows` is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const errs: Record<string, string> = {};
    if (rows.some((r) => r.accountId === '' && (r.amount ?? 0) > 0)) {
      errs.lines = t('openingBalances.errors.accountRequired');
    }
    if (locked && memo.trim().length < 3) errs.memo = t('openingBalances.errors.reasonRequired');
    if (!date) errs.entryDate = t('openingBalances.errors.dateRequired');
    else if (date > state.maxEntryDate) {
      errs.entryDate = t('openingBalances.issue.future_date', { date: state.maxEntryDate });
    }
    const body = {
      id: docId,
      replacesEntryId: current?.entryId ?? null,
      entryDate: date,
      memo: memo.trim() === '' ? null : memo.trim(),
      lines,
    };
    const parsed = putOpeningBalanceBodySchema.safeParse(body);
    if (!parsed.success && Object.keys(errs).length === 0) {
      errs.lines = t('openingBalances.issue.duplicate_account');
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0 || !parsed.success) return;
    try {
      await put.mutateAsync(parsed.data);
      toast.success({ key: 'openingBalances.saved' });
      onSaved?.();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        (err.details as { reason?: string } | undefined)?.reason === 'stale_opening_balance'
      ) {
        onStale();
        return;
      }
      const issues = serverIssues(err);
      if (Object.keys(issues).length > 0) {
        const msg = (c: string) => t(`openingBalances.issue.${c}`, { defaultValue: '' });
        const next: Record<string, string> = {};
        for (const [k, c] of Object.entries(issues)) next[k] = msg(c) || t('validation.required');
        setErrors(next);
        if (
          !next.entryDate &&
          !next.memo &&
          !next.lines &&
          !Object.keys(next).some((k) => k.startsWith('line:'))
        ) {
          setServerError(errorMessage(t, err));
        }
      } else {
        setServerError(errorMessage(t, err));
      }
    }
  };

  const clearing = current !== null && counted.length === 0;

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      {locked && <Alert tone="warn">{t('openingBalances.correctionNotice')}</Alert>}
      {serverError && <Alert>{serverError}</Alert>}
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            id="ob-date"
            type="date"
            dir="ltr"
            label={t('openingBalances.date')}
            value={date}
            max={state.maxEntryDate}
            disabled={dateFixed}
            hint={dateFixed ? t('openingBalances.dateFixed') : undefined}
            error={errors.entryDate}
            onChange={(e) => setDate(e.target.value)}
          />
          <Input
            id="ob-memo"
            label={t(locked ? 'openingBalances.reason' : 'openingBalances.memo')}
            value={memo}
            maxLength={200}
            error={errors.memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </div>
      </Card>

      <Card title={t('openingBalances.accounts')}>
        <ul className="flex flex-col gap-3" aria-label={t('openingBalances.accounts')}>
          {rows.map((r, i) => {
            const taken = new Set(rows.filter((x) => x.key !== r.key).map((x) => x.accountId));
            return (
              <li
                key={r.key}
                data-testid="ob-row"
                className="flex flex-wrap items-end gap-3 rounded-2xl border border-line p-3"
              >
                <Select
                  id={`ob-account-${i}`}
                  label={t('openingBalances.account')}
                  wrapperClassName="min-w-0 basis-full md:basis-72 md:flex-1"
                  value={r.accountId}
                  error={errors[`line:${i}`]}
                  onChange={(e) => pickAccount(r.key, e.target.value)}
                >
                  <option value="">{t('openingBalances.chooseAccount')}</option>
                  {accounts
                    .filter((a) => a.id === r.accountId || !taken.has(a.id))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} · {nameOf(a)}
                      </option>
                    ))}
                </Select>
                <MoneyInput
                  id={`ob-amount-${i}`}
                  label={t('openingBalances.amount')}
                  wrapperClassName="min-w-0 flex-1 basis-40"
                  value={r.amount}
                  onChange={(amount) => patch(r.key, { amount })}
                />
                <div
                  role="group"
                  aria-label={`${t('openingBalances.side')} ${i + 1}`}
                  className="flex min-h-12 overflow-hidden rounded-2xl border border-line"
                >
                  {(['debit', 'credit'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={r.side === s}
                      onClick={() => patch(r.key, { side: s })}
                      className={`min-h-12 min-w-16 px-4 text-base font-medium ${
                        r.side === s ? 'bg-primary text-white' : 'bg-white text-ink'
                      }`}
                    >
                      {t(`openingBalances.${s}`)}
                    </button>
                  ))}
                </div>
                <Button
                  variant="danger-ghost"
                  aria-label={`${t('common.delete')} ${i + 1}`}
                  onClick={() =>
                    setRows((rs) =>
                      rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [newRow()],
                    )
                  }
                >
                  {t('common.delete')}
                </Button>
              </li>
            );
          })}
        </ul>
        {errors.lines && (
          <p role="alert" className="mt-3 text-base text-danger">
            {errors.lines}
          </p>
        )}
        <Button
          variant="outline"
          className="mt-3"
          disabled={rows.length >= MAX_OPENING_BALANCE_LINES}
          onClick={() => setRows((rs) => [...rs, newRow()])}
        >
          {t('openingBalances.addRow')}
        </Button>
      </Card>

      <Card title={t('openingBalances.preview')}>
        <div data-testid="ob-preview" className="flex flex-col gap-2 text-lg">
          <PreviewRow label={t('openingBalances.totalDebit')} halalas={preview?.totalDebit ?? 0} />
          <PreviewRow
            label={t('openingBalances.totalCredit')}
            halalas={preview?.totalCredit ?? 0}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sand-soft px-4 py-3">
            <span className="font-medium">
              {t('openingBalances.capital')}{' '}
              <span className="text-base font-normal text-ink-soft">
                {preview && preview.equity.debit > 0
                  ? `(${t('openingBalances.debit')})`
                  : `(${t('openingBalances.credit')})`}
              </span>
            </span>
            <span data-testid="ob-capital" className="font-bold">
              <Amount
                halalas={preview ? Math.max(preview.equity.debit, preview.equity.credit) : 0}
              />
            </span>
          </div>
          <PreviewRow
            label={t('openingBalances.entryTotal')}
            halalas={preview?.entryTotal ?? 0}
            strong
          />
        </div>
        <p className="mt-3 text-sm text-ink-soft">{t('openingBalances.capitalNote')}</p>
        {clearing && (
          <div className="mt-3">
            <Alert tone="warn">{t('openingBalances.clearNotice')}</Alert>
          </div>
        )}
      </Card>

      <StickyActionBar>
        {onCancel && (
          <Button variant="outline" disabled={put.isPending} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        )}
        <Button type="submit" disabled={put.isPending}>
          {put.isPending
            ? t('common.saving')
            : t(
                locked
                  ? 'openingBalances.saveCorrection'
                  : current
                    ? 'openingBalances.saveChanges'
                    : 'openingBalances.save',
              )}
        </Button>
      </StickyActionBar>
    </form>
  );
}

function PreviewRow({
  label,
  halalas,
  strong = false,
}: {
  label: string;
  halalas: number;
  strong?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <span className={strong ? 'font-bold' : ''}>{label}</span>
      <span className={strong ? 'font-bold' : ''}>
        <Amount halalas={halalas} />
      </span>
    </div>
  );
}
