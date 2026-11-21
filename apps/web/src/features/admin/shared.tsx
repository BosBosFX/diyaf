import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { UseMutationResult } from '@tanstack/react-query';
import { nameSchema, sortOrderSchema } from '@diyaf/shared';
import { Dialog } from '../../components/ui/Dialog';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Input } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { errorMessage, isVersionConflict } from '../../lib/errors';
import { toast } from '../../stores/toast-store';

/** Picks the Arabic or English name for the current UI language. */
export function useName() {
  const { i18n } = useTranslation();
  return (x: { nameAr: string; nameEn: string }) => (i18n.language === 'ar' ? x.nameAr : x.nameEn);
}

/** The name in the other language, shown as a quiet second line. */
export function useOtherName() {
  const { i18n } = useTranslation();
  return (x: { nameAr: string; nameEn: string }) => (i18n.language === 'ar' ? x.nameEn : x.nameAr);
}

/** The Arabic + English name pair every catalog record has. */
export function NameFields({
  idPrefix,
  nameAr,
  nameEn,
  onChange,
  errors,
  autoFocus,
}: {
  idPrefix: string;
  nameAr: string;
  nameEn: string;
  onChange: (patch: { nameAr?: string; nameEn?: string }) => void;
  errors: Record<string, string>;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Input
        id={`${idPrefix}-nameAr`}
        label={t('fields.nameAr')}
        dir="rtl"
        lang="ar"
        value={nameAr}
        maxLength={80}
        autoFocus={autoFocus}
        error={errors.nameAr}
        onChange={(e) => onChange({ nameAr: e.target.value })}
      />
      <Input
        id={`${idPrefix}-nameEn`}
        label={t('fields.nameEn')}
        dir="ltr"
        lang="en"
        value={nameEn}
        maxLength={80}
        error={errors.nameEn}
        onChange={(e) => onChange({ nameEn: e.target.value })}
      />
    </div>
  );
}

/** Error banner for a failed save. A stale version offers a "reload" action. */
export function SaveError({
  error,
  onReload,
  onRetry,
}: {
  error: unknown;
  onReload?: () => void;
  /** Shown for errors that are not a version conflict (e.g. offline): saves again. */
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  if (!error) return null;
  const conflict = isVersionConflict(error);
  return (
    <Alert
      action={
        conflict && onReload ? (
          <Button variant="outline" onClick={onReload}>
            {t('common.reload')}
          </Button>
        ) : !conflict && onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        ) : undefined
      }
    >
      {errorMessage(t, error)}
    </Alert>
  );
}

/** Confirm-then-delete flow. Server refusals (409 has_dependants, last_owner…) stay in the dialog. */
export function useDeleteFlow<T extends { id: string }>(
  mutation: UseMutationResult<void, Error, string>,
  successKey: string,
) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  return {
    target,
    error,
    busy: mutation.isPending,
    ask: (item: T) => {
      setError(null);
      setTarget(item);
    },
    close: () => setTarget(null),
    confirm: async () => {
      if (!target) return;
      try {
        await mutation.mutateAsync(target.id);
        toast.success({ key: successKey });
        setTarget(null);
      } catch (err) {
        setError(errorMessage(t, err));
      }
    },
  };
}

export function DeleteDialog<T extends { id: string }>({
  flow,
  title,
  body,
}: {
  flow: ReturnType<typeof useDeleteFlow<T>>;
  title: string;
  body: ReactNode;
}) {
  return (
    <ConfirmDialog
      open={flow.target !== null}
      title={title}
      body={body}
      busy={flow.busy}
      error={flow.error}
      onConfirm={() => void flow.confirm()}
      onClose={flow.close}
    />
  );
}

/** Edit + Delete buttons for list rows (48px tap targets, never hover-only). */
export function RowActions({
  onEdit,
  onDelete,
  editLabel,
  deleteLabel,
}: {
  onEdit: () => void;
  onDelete?: () => void;
  editLabel?: string;
  deleteLabel?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-end gap-4">
      <Button variant="ghost" onClick={onEdit} aria-label={editLabel}>
        {t('common.edit')}
      </Button>
      {onDelete && (
        <Button variant="danger-ghost" onClick={onDelete} aria-label={deleteLabel}>
          {t('common.delete')}
        </Button>
      )}
    </div>
  );
}

/** Loading placeholder shaped like the content (P3-05). `kpis` mirrors the KpiTile grid. */
export function LoadSkeleton({ skeleton = 'rows' }: { skeleton?: 'kpis' | 'rows' | 'cards' }) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t('app.loading')}>
      {skeleton === 'kpis' && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-3xl" />
          ))}
        </div>
      )}
      {skeleton === 'rows' && (
        <div className="flex flex-col gap-3 rounded-3xl border border-line bg-white p-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      )}
      {skeleton === 'cards' && (
        <div className="flex flex-col gap-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-20 rounded-3xl" />
          ))}
        </div>
      )}
    </div>
  );
}

export function LoadState({
  isPending,
  error,
  onRetry,
  skeleton = 'rows',
}: {
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  skeleton?: 'kpis' | 'rows' | 'cards';
}) {
  const { t } = useTranslation();
  if (isPending) return <LoadSkeleton skeleton={skeleton} />;
  if (error) {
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
  return null;
}

/** Next sort order for a new row: highest existing + 10 (0 for an empty list). */
export function nextSortOrder(rows: readonly { sortOrder: number }[]): number {
  return rows.length === 0 ? 0 : Math.max(...rows.map((r) => r.sortOrder)) + 10;
}

export interface NameSortValues {
  nameAr: string;
  nameEn: string;
  sortOrder: number;
}

/** Sheet with the bilingual name + sort order, shared by stations and floor areas. */
export function NameSortDialog({
  title,
  record,
  nextSort,
  onSave,
  onClose,
  onReload,
}: {
  title: string;
  record?: NameSortValues;
  nextSort: number;
  /** Throw to keep the dialog open and show the error. */
  onSave: (v: NameSortValues) => Promise<void>;
  onClose: () => void;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const [nameAr, setNameAr] = useState(record?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(record?.nameEn ?? '');
  const [sort, setSort] = useState(String(record?.sortOrder ?? nextSort));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    const fe: Record<string, string> = {};
    if (!nameSchema.safeParse(nameAr).success) fe.nameAr = t('validation.required');
    if (!nameSchema.safeParse(nameEn).success) fe.nameEn = t('validation.required');
    const sortOrder = /^\d{1,7}$/.test(sort.trim()) ? Number(sort) : Number.NaN;
    if (!sortOrderSchema.safeParse(sortOrder).success) fe.sortOrder = t('validation.invalid');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      await onSave({ nameAr: nameAr.trim(), nameEn: nameEn.trim(), sortOrder });
      onClose();
    } catch (err) {
      setSaveError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="name-sort-form" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="name-sort-form"
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError
          error={saveError}
          onReload={() => {
            onReload();
            onClose();
          }}
        />
        <NameFields
          idPrefix="ns"
          nameAr={nameAr}
          nameEn={nameEn}
          errors={errors}
          autoFocus
          onChange={(p) => {
            if (p.nameAr !== undefined) setNameAr(p.nameAr);
            if (p.nameEn !== undefined) setNameEn(p.nameEn);
          }}
        />
        <Input
          id="ns-sort"
          label={t('fields.sortOrder')}
          hint={t('fields.sortOrderHint')}
          dir="ltr"
          inputMode="numeric"
          wrapperClassName="max-w-40"
          value={sort}
          error={errors.sortOrder}
          onChange={(e) => setSort(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
