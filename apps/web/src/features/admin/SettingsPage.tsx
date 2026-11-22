import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { updateTenantSettingsSchema, vatNumberSchema, crNumberSchema } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { StickyActionBar } from '../../components/ui/StickyActionBar';
import { ImageUpload } from '../../components/ui/ImageUpload';
import { Input, Textarea } from '../../components/ui/Input';
import { Card, PageHeader } from '../../components/ui/PageHeader';
import { bpToPercentInput, parsePercentToBp } from '../../lib/format';
import { fieldErrors, validateField } from '../../lib/validation';
import type { SettingsDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { useSettings, useUpdateSettings } from './data';
import { LoadState, SaveError } from './shared';

interface FormState {
  // tenant
  nameAr: string;
  nameEn: string;
  vatNumber: string;
  crNumber: string;
  logoUrl: string | null;
  receiptFooterAr: string;
  receiptFooterEn: string;
  discountPct: string;
}

const TENANT_FIELDS = [
  'nameAr',
  'nameEn',
  'vatNumber',
  'crNumber',
  'logoUrl',
  'receiptFooterAr',
  'receiptFooterEn',
  'discountPct',
] as const;
function toForm(d: SettingsDto): FormState {
  const { tenant: te } = d;
  return {
    nameAr: te.nameAr,
    nameEn: te.nameEn,
    vatNumber: te.vatNumber ?? '',
    crNumber: te.crNumber ?? '',
    logoUrl: te.logoUrl,
    receiptFooterAr: te.receiptFooterAr ?? '',
    receiptFooterEn: te.receiptFooterEn ?? '',
    discountPct: bpToPercentInput(te.discountApprovalBp),
  };
}

function tenantPayload(f: FormState, version: number) {
  return {
    version,
    nameAr: f.nameAr,
    nameEn: f.nameEn,
    vatNumber: f.vatNumber,
    crNumber: f.crNumber,
    logoUrl: f.logoUrl,
    receiptFooterAr: f.receiptFooterAr,
    receiptFooterEn: f.receiptFooterEn,
    discountApprovalBp: parsePercentToBp(f.discountPct) ?? Number.NaN,
  };
}

const differs = (a: FormState, b: FormState, keys: readonly (keyof FormState)[]) =>
  keys.some((k) => a[k] !== b[k]);

export function SettingsPage() {
  const { t } = useTranslation();
  const q = useSettings();
  const [epoch, setEpoch] = useState(0);

  return (
    <div>
      <div className="mx-auto max-w-3xl">
        <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      </div>
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && (
        <SettingsForm
          key={`${q.data.tenant.version}-${epoch}`}
          data={q.data}
          onReload={async () => {
            await q.refetch();
            setEpoch((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function SettingsForm({ data, onReload }: { data: SettingsDto; onReload: () => Promise<void> }) {
  const { t } = useTranslation();
  const save = useUpdateSettings();
  const initial = useMemo(() => toForm(data), [data]);
  const [f, setF] = useState<FormState>(initial);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const touch = (k: string) => setTouched((s) => new Set(s).add(k));

  const tenantDirty = differs(f, initial, TENANT_FIELDS);

  // Run both section schemas on every render so VAT/CR errors appear while typing.
  const allErrors = useMemo(() => {
    const out: Record<string, string> = {};
    const te = tenantDirty
      ? updateTenantSettingsSchema.safeParse(tenantPayload(f, data.tenant.version))
      : null;
    if (te && !te.success) Object.assign(out, fieldErrors(t, te.error.issues));
    if (out.discountApprovalBp) out.discountPct = out.discountApprovalBp;
    return out;
  }, [f, data, t, tenantDirty]);

  const err = (field: string, live = false) =>
    submitted || touched.has(field) || (live && f[field as keyof FormState] !== '')
      ? (allErrors[field] ?? null)
      : null;

  // Standalone checks keep the message identical to what the shared schema enforces.
  const vatError =
    f.vatNumber !== '' || touched.has('vatNumber') || submitted
      ? validateField(t, 'vatNumber', vatNumberSchema, f.vatNumber)
      : null;
  const crError =
    f.crNumber !== '' ? validateField(t, 'crNumber', crNumberSchema, f.crNumber) : null;

  const doSave = async () => {
    setSubmitted(true);
    if (Object.keys(allErrors).length > 0) return;
    if (!tenantDirty) return;
    try {
      await save.mutateAsync({ tenant: tenantPayload(f, data.tenant.version) });
      toast.success({ key: 'settings.saved' });
    } catch {
      /* shown by the Alert inside the save bar */
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void doSave();
  };

  const dirty = tenantDirty;

  return (
    <form onSubmit={submit} noValidate>
      <div className="mx-auto flex max-w-3xl flex-col gap-6 ">
        <Card title={t('settings.business')}>
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id="s-nameAr"
                label={t('fields.nameAr')}
                dir="rtl"
                lang="ar"
                value={f.nameAr}
                error={err('nameAr')}
                onChange={(e) => set('nameAr', e.target.value)}
                onBlur={() => touch('nameAr')}
              />
              <Input
                id="s-nameEn"
                label={t('fields.nameEn')}
                dir="ltr"
                lang="en"
                value={f.nameEn}
                error={err('nameEn')}
                onChange={(e) => set('nameEn', e.target.value)}
                onBlur={() => touch('nameEn')}
              />
              <Input
                id="s-vat"
                label={t('settings.vatNumber')}
                hint={t('settings.vatHint')}
                dir="ltr"
                inputMode="numeric"
                maxLength={15}
                value={f.vatNumber}
                error={vatError}
                onChange={(e) => set('vatNumber', e.target.value)}
                onBlur={() => touch('vatNumber')}
              />
              <Input
                id="s-cr"
                label={t('settings.crNumber')}
                hint={t('settings.crHint')}
                dir="ltr"
                inputMode="numeric"
                maxLength={10}
                value={f.crNumber}
                error={crError}
                onChange={(e) => set('crNumber', e.target.value)}
                onBlur={() => touch('crNumber')}
              />
            </div>
            <ImageUpload
              label={t('settings.logo')}
              value={f.logoUrl}
              onChange={(url) => set('logoUrl', url)}
              shape="wide"
            />
            <div className="grid gap-4 md:grid-cols-2">
              <Textarea
                id="s-footerAr"
                label={t('settings.footerAr')}
                dir="rtl"
                lang="ar"
                maxLength={300}
                value={f.receiptFooterAr}
                error={err('receiptFooterAr')}
                onChange={(e) => set('receiptFooterAr', e.target.value)}
              />
              <Textarea
                id="s-footerEn"
                label={t('settings.footerEn')}
                dir="ltr"
                lang="en"
                maxLength={300}
                value={f.receiptFooterEn}
                error={err('receiptFooterEn')}
                onChange={(e) => set('receiptFooterEn', e.target.value)}
              />
            </div>
            <Input
              id="s-discount"
              label={t('settings.discountThreshold')}
              hint={t('settings.discountHint')}
              dir="ltr"
              inputMode="decimal"
              wrapperClassName="md:max-w-xs"
              value={f.discountPct}
              error={err('discountPct')}
              onChange={(e) => set('discountPct', e.target.value)}
              onBlur={() => touch('discountPct')}
            />
          </div>
        </Card>

        <Card title={t('settings.branchesTitle')}>
          <p className="mb-3 text-ink-soft">{t('settings.branchMoved')}</p>
          <Link
            to="/admin/branches"
            className="inline-flex min-h-12 items-center rounded-2xl px-2 font-medium text-primary active:bg-primary-soft"
          >
            {t('settings.branchLink')}
          </Link>
        </Card>
      </div>

      <StickyActionBar data-testid="save-bar">
        <div className="flex w-full flex-col gap-3">
          <SaveError
            error={save.error}
            onReload={() => void onReload()}
            onRetry={() => void doSave()}
          />
          <div className="flex items-center gap-4">
            <p className="min-w-0 flex-1 text-base text-ink-soft">
              {dirty ? t('settings.unsaved') : ''}
            </p>
            <Button type="submit" disabled={!dirty || save.isPending} className="min-w-40">
              {save.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </div>
      </StickyActionBar>
    </form>
  );
}
