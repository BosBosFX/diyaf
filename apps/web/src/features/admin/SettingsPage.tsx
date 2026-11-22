import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { updateTenantSettingsSchema } from '@diyaf/shared';
import { SaveBar } from '../../components/form/SaveBar';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { FormLayout } from '../../components/layout/FormLayout';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Icon } from '../../components/ui/icons';
import { ImageUpload } from '../../components/ui/ImageUpload';
import { Input, Textarea } from '../../components/ui/Input';
import { Card, PageHeader } from '../../components/ui/PageHeader';
import { SectionCard } from '../../components/ui/SectionCard';
import { useBranches, useBranchScope, useActiveBranches } from '../../lib/branch-scope';
import { useBreakpoint } from '../../lib/breakpoints';
import { bpToPercentInput, parsePercentToBp } from '../../lib/format';
import { fieldErrors } from '../../lib/validation';
import type { SettingsDto } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';
import { toast } from '../../stores/toast-store';
import { useSettings, useUpdateSettings } from './data';
import { buildSampleReceipt } from './settings/sample-receipt';
import { SettingsPreview, SettingsPreviewSheetBody } from './settings/SettingsPreview';
import { LoadState, SaveError } from './shared';

interface FormState extends Record<string, unknown> {
  nameAr: string;
  nameEn: string;
  vatNumber: string;
  crNumber: string;
  logoUrl: string | null;
  receiptFooterAr: string;
  receiptFooterEn: string;
  discountPct: string;
}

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

export function SettingsPage() {
  const { t } = useTranslation();
  const q = useSettings();
  const [epoch, setEpoch] = useState(0);

  if (!q.data) {
    return (
      <div>
        <FormLayout kind="form">
          <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
          <LoadState
            isPending={q.isPending}
            error={q.error}
            onRetry={() => void q.refetch()}
            skeleton="form"
          />
        </FormLayout>
      </div>
    );
  }
  return (
    <SettingsForm
      key={epoch}
      data={q.data}
      onReload={async () => {
        await q.refetch();
        setEpoch((n) => n + 1);
      }}
    />
  );
}

function SettingsForm({ data, onReload }: { data: SettingsDto; onReload: () => Promise<void> }) {
  const { t } = useTranslation();
  const save = useUpdateSettings();
  const bp = useBreakpoint();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [issuedAt] = useState(() => new Date(Math.floor(Date.now() / 1000) * 1000));

  const form = useForm<FormState>({
    initial: useMemo(() => toForm(data), [data]),
    validate: (v) => {
      const out: Record<string, string> = {};
      const r = updateTenantSettingsSchema.safeParse(tenantPayload(v, data.tenant.version));
      if (!r.success) Object.assign(out, fieldErrors(t, r.error.issues));
      if (out.discountApprovalBp) out.discountPct = out.discountApprovalBp;
      return out;
    },
  });
  const { formRef } = form;
  const { values: f } = form;
  useUnsavedGuard(form.dirty);

  const doSave = async () => {
    if (!form.submit() || !form.dirty) return;
    try {
      await save.mutateAsync({ tenant: tenantPayload(f, data.tenant.version) });
      form.commit();
      toast.success({ key: 'settings.saved' });
    } catch {
      /* shown by the Alert inside the save bar */
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void doSave();
  };

  // Live preview data: the branch the owner is looking at, else the first active one.
  const scope = useBranchScope();
  const allBranches = useBranches().data;
  const active = useActiveBranches();
  const user = useAuthStore((s) => s.user);
  const branch =
    (scope.kind === 'branch' ? allBranches?.find((b) => b.id === scope.branchId) : undefined) ??
    active[0] ??
    null;
  const model = buildSampleReceipt({
    nameAr: f.nameAr,
    nameEn: f.nameEn,
    vatNumber: f.vatNumber,
    crNumber: f.crNumber,
    logoUrl: f.logoUrl,
    footerAr: f.receiptFooterAr,
    footerEn: f.receiptFooterEn,
    timezone: data.tenant.timezone,
    branch,
    cashier: user ? { nameAr: user.nameAr, nameEn: user.nameEn } : null,
    issuedAt,
  });

  return (
    <div>
      <PageHeader
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
        scopeNote={active.length >= 2 ? t('shell.appliesToAllBranches') : undefined}
        actions={
          bp !== 'desktop' ? (
            <Button variant="outline" data-testid="preview-open" onClick={() => setSheetOpen(true)}>
              <Icon name="receipt" className="size-5" />
              {t('settings.previewOpen')}
            </Button>
          ) : undefined
        }
      />
      <FormLayout kind="form-with-aside" aside={<SettingsPreview model={model} />}>
        <form
          id="settings-form"
          ref={formRef}
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-6"
        >
          <SectionCard
            icon="idCard"
            title={t('settings.identityTitle')}
            description={t('settings.identityDesc')}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id="s-nameAr"
                label={t('fields.nameAr')}
                dir="rtl"
                lang="ar"
                value={f.nameAr}
                error={form.error('nameAr')}
                onChange={(e) => form.set('nameAr', e.target.value)}
                onBlur={form.onBlur('nameAr')}
              />
              <Input
                id="s-nameEn"
                label={t('fields.nameEn')}
                dir="ltr"
                lang="en"
                value={f.nameEn}
                error={form.error('nameEn')}
                onChange={(e) => form.set('nameEn', e.target.value)}
                onBlur={form.onBlur('nameEn')}
              />
            </div>
            <ImageUpload
              label={t('settings.logo')}
              value={f.logoUrl}
              onChange={(url) => form.set('logoUrl', url)}
              shape="wide"
              hint={t('image.logoHint')}
              note={t('image.logoSaveNote')}
            />
          </SectionCard>

          <SectionCard
            icon="taxDoc"
            title={t('settings.taxTitle')}
            description={t('settings.taxDesc')}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                id="s-vat"
                label={t('settings.vatNumber')}
                hint={t('settings.vatHint')}
                dir="ltr"
                inputMode="numeric"
                normalize="id"
                maxDigits={15}
                value={f.vatNumber}
                error={form.error('vatNumber')}
                onChange={(e) => form.set('vatNumber', e.target.value)}
                onBlur={form.onBlur('vatNumber')}
              />
              <Input
                id="s-cr"
                label={t('settings.crNumber')}
                hint={t('settings.crHint')}
                dir="ltr"
                inputMode="numeric"
                normalize="id"
                maxDigits={10}
                value={f.crNumber}
                error={form.error('crNumber')}
                onChange={(e) => form.set('crNumber', e.target.value)}
                onBlur={form.onBlur('crNumber')}
              />
            </div>
          </SectionCard>

          <SectionCard
            icon="receipt"
            title={t('settings.receiptTitle')}
            description={t('settings.receiptDesc')}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Textarea
                id="s-footerAr"
                label={t('settings.footerAr')}
                hint={t('settings.footerHint')}
                dir="rtl"
                lang="ar"
                rows={2}
                maxLength={300}
                value={f.receiptFooterAr}
                error={form.error('receiptFooterAr')}
                onChange={(e) => form.set('receiptFooterAr', e.target.value)}
                onBlur={form.onBlur('receiptFooterAr')}
              />
              <Textarea
                id="s-footerEn"
                label={t('settings.footerEn')}
                hint={t('settings.footerHint')}
                dir="ltr"
                lang="en"
                rows={2}
                maxLength={300}
                value={f.receiptFooterEn}
                error={form.error('receiptFooterEn')}
                onChange={(e) => form.set('receiptFooterEn', e.target.value)}
                onBlur={form.onBlur('receiptFooterEn')}
              />
            </div>
          </SectionCard>

          <SectionCard
            icon="shieldCheck"
            title={t('settings.rulesTitle')}
            description={t('settings.rulesDesc')}
          >
            <Input
              id="s-discount"
              label={t('settings.discountThreshold')}
              hint={t('settings.discountHint')}
              dir="ltr"
              inputMode="decimal"
              normalize="decimal"
              suffix="%"
              width="xs"
              value={f.discountPct}
              error={form.error('discountPct')}
              onChange={(e) => form.set('discountPct', e.target.value)}
              onBlur={form.onBlur('discountPct')}
            />
          </SectionCard>
        </form>

        <div className="mt-6">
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
      </FormLayout>

      <SaveBar
        formId="settings-form"
        layout="form-with-aside"
        dirty={form.dirty}
        saving={save.isPending}
        onDiscard={() => {
          form.reset();
          save.reset();
        }}
        error={
          <SaveError
            error={save.error}
            onReload={() => void onReload()}
            onRetry={() => void doSave()}
          />
        }
      />

      {bp !== 'desktop' && (
        <Dialog
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={t('settings.previewSheetTitle')}
          variant="sheet"
        >
          <SettingsPreviewSheetBody model={model} />
        </Dialog>
      )}
    </div>
  );
}
