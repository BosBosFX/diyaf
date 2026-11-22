import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  EXPENSE_DESCRIPTION_MAX,
  EXPENSE_REFERENCE_MAX,
  PAID_FROM,
  SUPPLIER_NAME_MAX,
  createExpenseBodySchema,
  newId,
  splitVatInclusive,
  type CreateExpenseBody,
  type PaidFrom,
  type ReportsMeta,
} from '@diyaf/shared';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Amount } from '../../components/ui/Amount';
import { Input } from '../../components/ui/Input';
import { MoneyInput } from '../../components/ui/MoneyInput';
import { Select } from '../../components/ui/Select';
import { Switch } from '../../components/ui/Switch';
import { ApiError } from '../../lib/api-client';
import { useActiveBranches, useBranchScope } from '../../lib/branch-scope';
import { errorMessage } from '../../lib/errors';
import { toast } from '../../stores/toast-store';
import { useExpenseCategories, useCreateExpense } from './data';

/** Server refusals specific to expenses (400 not_expense_category / future_date). */
export function expenseErrorMessage(t: TFunction, err: unknown): string {
  if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
    const d = err.details as unknown;
    const issues = Array.isArray(d)
      ? d
      : d && typeof d === 'object' && 'issues' in d
        ? ((d as { issues: unknown }).issues as unknown[])
        : [];
    const codes = [
      ...issues.map((i) =>
        i && typeof i === 'object' ? (i as { message?: string }).message : undefined,
      ),
      d && typeof d === 'object' && 'reason' in d ? (d as { reason?: string }).reason : undefined,
    ];
    for (const c of codes) {
      if (c === 'not_expense_category' || c === 'future_date') return t(`expenses.errors.${c}`);
    }
  }
  return errorMessage(t, err);
}

const FIELD_MESSAGES: Record<string, string> = {
  supplierVatNumber: 'validation.vat',
  total: 'expenses.errors.total',
  expenseDate: 'expenses.errors.date',
};

interface ExpenseValues extends Record<string, unknown> {
  expenseDate: string;
  accountId: string;
  description: string;
  total: number | null;
  vatIncluded: boolean;
  paidFrom: PaidFrom;
  supplierName: string;
  supplierVatNumber: string;
  reference: string;
  branchId: string;
}

export function ExpenseForm({
  open,
  meta,
  onClose,
}: {
  open: boolean;
  meta: ReportsMeta;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const categories = useExpenseCategories();
  const create = useCreateExpense();
  const [id] = useState(newId);
  const scope = useBranchScope();
  const activeBranches = useActiveBranches();
  const chooseBranch = scope.kind !== 'locked' && activeBranches.length > 1;
  const [serverError, setServerError] = useState<string | null>(null);

  const buildBody = (v: ExpenseValues): CreateExpenseBody => ({
    id,
    ...(chooseBranch && v.branchId ? { branchId: v.branchId } : {}),
    expenseDate: v.expenseDate,
    accountId: v.accountId,
    description: v.description,
    total: v.total ?? 0,
    vatIncluded: v.vatIncluded,
    paidFrom: v.paidFrom,
    supplierName: v.supplierName,
    supplierVatNumber: v.supplierVatNumber,
    reference: v.reference,
  });

  const form = useForm<ExpenseValues>({
    initial: {
      expenseDate: meta.today,
      accountId: '',
      description: '',
      total: null,
      vatIncluded: true,
      paidFrom: 'cash',
      supplierName: '',
      supplierVatNumber: '',
      reference: '',
      // Default: the scope branch, else the first by code (= the API default branch).
      branchId: scope.kind === 'branch' ? scope.branchId : (activeBranches[0]?.id ?? ''),
    },
    validate: (v) => {
      const out: Record<string, string> = {};
      const parsed = createExpenseBodySchema.safeParse(buildBody(v));
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? '_');
          if (out[field]) continue;
          out[field] = t(FIELD_MESSAGES[field] ?? 'validation.required');
        }
      }
      return out;
    },
  });
  const { formRef } = form;
  const guard = useUnsavedGuard(form.dirty);
  const v = form.values;

  // Live preview only: the server recomputes the real figures (computeExpenseAmounts).
  const total = v.total;
  const preview =
    total !== null && total > 0
      ? v.vatIncluded
        ? splitVatInclusive(total)
        : { gross: total, net: total, vat: 0 }
      : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);
    if (!form.submit()) return;
    try {
      await create.mutateAsync(buildBody(v));
      toast.success({ key: 'expenses.created' });
      onClose();
    } catch (err) {
      setServerError(expenseErrorMessage(t, err));
    }
  };

  const name = (a: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? a.nameAr : a.nameEn;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      guard={guard}
      variant="sheet"
      title={t('expenses.new')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="expense-form" busy={create.isPending}>
            {create.isPending ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="expense-form"
        ref={formRef}
        noValidate
        onSubmit={(e) => void submit(e)}
        className="flex flex-col gap-4"
      >
        {serverError && <Alert>{serverError}</Alert>}
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            id="exp-date"
            type="date"
            dir="ltr"
            label={t('expenses.date')}
            value={v.expenseDate}
            max={meta.today}
            error={form.error('expenseDate')}
            onBlur={form.onBlur('expenseDate')}
            onChange={(e) => form.set('expenseDate', e.target.value)}
          />
          <Select
            id="exp-category"
            label={t('expenses.category')}
            value={v.accountId}
            error={form.error('accountId')}
            onBlur={form.onBlur('accountId')}
            onChange={(e) => form.set('accountId', e.target.value)}
          >
            <option value="">{t('expenses.chooseCategory')}</option>
            {categories.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {name(a)}
              </option>
            ))}
          </Select>
        </div>
        {chooseBranch && (
          <Select
            id="exp-branch"
            label={t('reports.branch')}
            value={v.branchId}
            error={form.error('branchId')}
            onBlur={form.onBlur('branchId')}
            onChange={(e) => form.set('branchId', e.target.value)}
          >
            {activeBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {name(b)}
              </option>
            ))}
          </Select>
        )}
        <Input
          id="exp-description"
          label={t('expenses.description')}
          value={v.description}
          maxLength={EXPENSE_DESCRIPTION_MAX}
          error={form.error('description')}
          onBlur={form.onBlur('description')}
          onChange={(e) => form.set('description', e.target.value)}
        />
        <MoneyInput
          id="exp-total"
          label={t('expenses.total')}
          hint={t('expenses.totalHint')}
          value={v.total}
          error={form.error('total')}
          onBlur={form.onBlur('total')}
          onChange={(a) => form.set('total', a)}
        />
        <Switch
          id="exp-vat"
          checked={v.vatIncluded}
          onChange={(x) => form.set('vatIncluded', x)}
          label={t('expenses.vatIncluded')}
        />
        <div
          aria-live="polite"
          data-testid="vat-preview"
          className="rounded-2xl bg-primary-soft/60 p-4 text-base"
        >
          <div className="flex justify-between">
            <span>{t('expenses.net')}</span>
            {preview ? <Amount halalas={preview.net} /> : <span>-</span>}
          </div>
          <div className="flex justify-between">
            <span>{t('expenses.vat')}</span>
            {preview ? <Amount halalas={preview.vat} /> : <span>-</span>}
          </div>
          <div className="flex justify-between font-bold">
            <span>{t('expenses.total')}</span>
            {preview ? <Amount halalas={preview.gross} /> : <span>-</span>}
          </div>
          <p className="mt-2 text-sm text-ink-soft">{t('expenses.previewNote')}</p>
        </div>
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1 text-base font-medium text-ink">{t('expenses.paidFrom')}</legend>
          {PAID_FROM.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={v.paidFrom === p}
              onClick={() => form.set('paidFrom', p)}
              className={`min-h-12 flex-1 rounded-2xl border px-6 text-lg font-medium ${
                v.paidFrom === p
                  ? 'border-primary bg-primary text-white'
                  : 'border-line bg-white text-ink active:bg-primary-soft'
              }`}
            >
              {t(`expenses.paid.${p}`)}
            </button>
          ))}
        </fieldset>
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            id="exp-supplier"
            label={t('expenses.supplier')}
            value={v.supplierName}
            maxLength={SUPPLIER_NAME_MAX}
            onChange={(e) => form.set('supplierName', e.target.value)}
          />
          <Input
            id="exp-supplier-vat"
            label={t('expenses.supplierVat')}
            hint={t('settings.vatHint')}
            dir="ltr"
            inputMode="numeric"
            normalize="id"
            maxDigits={15}
            value={v.supplierVatNumber}
            error={form.error('supplierVatNumber')}
            onBlur={form.onBlur('supplierVatNumber')}
            onChange={(e) => form.set('supplierVatNumber', e.target.value)}
          />
        </div>
        <Input
          id="exp-reference"
          label={t('expenses.reference')}
          value={v.reference}
          maxLength={EXPENSE_REFERENCE_MAX}
          onChange={(e) => form.set('reference', e.target.value)}
        />
      </form>
    </Dialog>
  );
}
