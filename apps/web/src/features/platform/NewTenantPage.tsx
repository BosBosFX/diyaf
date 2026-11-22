import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createTenantBodySchema, newId } from '@diyaf/shared';
import type { CreateTenantBody, CreateTenantResponse, PlatformTenantDetail } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PageHeader, Card } from '../../components/ui/PageHeader';
import { ApiError } from '../../lib/api-client';
import { platformApi } from '../../lib/platform-api';
import { LogoUpload } from './LogoUpload';
import { TempPasswordCard, fieldErrorsFrom, platformError } from './shared';

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

const EMPTY = {
  slug: '',
  nameAr: '',
  nameEn: '',
  vatNumber: '',
  crNumber: '',
  timezone: 'Asia/Riyadh',
  receiptFooterAr: '',
  receiptFooterEn: '',
  branchNameAr: '',
  branchNameEn: '',
  branchCity: '',
  branchPhone: '',
  ownerNameAr: '',
  ownerNameEn: '',
  ownerEmail: '',
};
type Form = typeof EMPTY;

const blank = (s: string) => (s.trim() === '' ? undefined : s.trim());

export function NewTenantPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Held in component state ONLY: the temporary password never enters a cache, store or storage.
  const [result, setResult] = useState<CreateTenantResponse | null>(null);
  const [tenant, setTenant] = useState<PlatformTenantDetail | null>(null);
  // Idempotent retry: one client id per form instance.
  const [clientId] = useState(() => newId());

  const set = (k: keyof Form) => (e: { target: { value: string } }) => {
    const v = e.target.value;
    setF((p) => {
      const n = { ...p, [k]: v };
      if (k === 'nameEn' && !slugTouched) n.slug = slugify(v);
      return n;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      id: clientId,
      slug: f.slug,
      nameAr: f.nameAr,
      nameEn: f.nameEn,
      vatNumber: f.vatNumber,
      crNumber: blank(f.crNumber),
      timezone: blank(f.timezone),
      receiptFooterAr: blank(f.receiptFooterAr),
      receiptFooterEn: blank(f.receiptFooterEn),
      branch: {
        nameAr: f.branchNameAr,
        nameEn: f.branchNameEn,
        city: blank(f.branchCity),
        phone: blank(f.branchPhone),
      },
      owner: { nameAr: f.ownerNameAr, nameEn: f.ownerNameEn, email: f.ownerEmail },
    };
    const parsed = createTenantBodySchema.safeParse(body);
    if (!parsed.success) {
      setErrs(fieldErrorsFrom(t as never, parsed.error));
      setError(null);
      return;
    }
    setErrs({});
    setBusy(true);
    setError(null);
    try {
      const res = await platformApi.createTenant(parsed.data as CreateTenantBody);
      setResult(res);
      setTenant(res.tenant);
      void qc.invalidateQueries({ queryKey: ['platform', 'tenants'] });
    } catch (err) {
      const d =
        err instanceof ApiError && err.code === 'CONFLICT'
          ? (err.details as { field?: string } | undefined)
          : undefined;
      if (d?.field === 'slug') setErrs({ slug: t('platform.validation.slugTaken') });
      else if (d?.field === 'owner.email')
        setErrs({ 'owner.email': t('platform.validation.emailTaken') });
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (result && tenant) {
    return (
      <>
        <PageHeader title={t('platform.new.createdTitle')} subtitle={tenant.nameEn} />
        <div className="flex max-w-2xl flex-col gap-4">
          <Card title={t('platform.temp.title')}>
            <TempPasswordCard
              email={tenant.owners[0]?.email ?? f.ownerEmail}
              password={result.temporaryPassword}
              expiresAt={result.temporaryPasswordExpiresAt}
            />
          </Card>
          <Card title={t('platform.logo.title')}>
            <LogoUpload tenantId={tenant.id} logoUrl={tenant.logoUrl} onDone={setTenant} />
          </Card>
          <Button onClick={() => void navigate(`/platform/tenants/${tenant.id}`)}>
            {t('platform.new.open')}
          </Button>
        </div>
      </>
    );
  }

  const field = (
    id: keyof Form,
    label: string,
    errKey: string,
    extra: { dir?: 'ltr'; hint?: string; type?: string } = {},
  ) => (
    <Input
      id={`f-${id}`}
      label={label}
      value={f[id]}
      error={errs[errKey]}
      onChange={set(id)}
      {...extra}
    />
  );

  return (
    <>
      <PageHeader title={t('platform.new.title')} />
      <form noValidate onSubmit={(e) => void submit(e)} className="flex max-w-3xl flex-col gap-4">
        <Card title={t('platform.new.business')}>
          <div className="grid gap-4 sm:grid-cols-2">
            {field('nameAr', t('platform.fields.nameAr'), 'nameAr')}
            {field('nameEn', t('platform.fields.nameEn'), 'nameEn', { dir: 'ltr' })}
            <Input
              id="f-slug"
              dir="ltr"
              label={t('platform.fields.slug')}
              hint={t('platform.fields.slugHint')}
              value={f.slug}
              error={errs.slug}
              onChange={(e) => {
                setSlugTouched(true);
                set('slug')(e);
              }}
            />
            {field('timezone', t('platform.fields.timezone'), 'timezone', { dir: 'ltr' })}
            {field('vatNumber', t('platform.fields.vat'), 'vatNumber', {
              dir: 'ltr',
              hint: t('platform.fields.vatHint'),
            })}
            {field('crNumber', t('platform.fields.cr'), 'crNumber', { dir: 'ltr' })}
            {field('receiptFooterAr', t('platform.fields.footerAr'), 'receiptFooterAr')}
            {field('receiptFooterEn', t('platform.fields.footerEn'), 'receiptFooterEn', {
              dir: 'ltr',
            })}
          </div>
          <p className="mt-3 text-sm text-ink-soft">{t('platform.new.logoLater')}</p>
        </Card>
        <Card title={t('platform.new.branch')}>
          <div className="grid gap-4 sm:grid-cols-2">
            {field('branchNameAr', t('platform.fields.nameAr'), 'branch.nameAr')}
            {field('branchNameEn', t('platform.fields.nameEn'), 'branch.nameEn', { dir: 'ltr' })}
            {field('branchCity', t('platform.fields.city'), 'branch.city')}
            {field('branchPhone', t('platform.fields.phone'), 'branch.phone', { dir: 'ltr' })}
          </div>
        </Card>
        <Card title={t('platform.new.owner')}>
          <div className="grid gap-4 sm:grid-cols-2">
            {field('ownerNameAr', t('platform.fields.nameAr'), 'owner.nameAr')}
            {field('ownerNameEn', t('platform.fields.nameEn'), 'owner.nameEn', { dir: 'ltr' })}
            <div className="sm:col-span-2">
              {field('ownerEmail', t('login.email'), 'owner.email', { dir: 'ltr', type: 'email' })}
            </div>
          </div>
        </Card>
        {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy} className="max-sm:w-full">
            {busy ? t('common.saving') : t('platform.new.submit')}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            className="max-sm:w-full"
            onClick={() => void navigate('/platform')}
          >
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </>
  );
}
