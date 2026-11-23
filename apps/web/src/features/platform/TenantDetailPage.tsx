import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { updatePlatformTenantBodySchema } from '@diyaf/shared';
import type { PlatformOwnerDto, PlatformTenantDetail } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { DateTime } from '../../components/ui/DateTime';
import { Dialog } from '../../components/ui/Dialog';
import { Input, Textarea } from '../../components/ui/Input';
import { PageHeader, Card } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { toast } from '../../stores/toast-store';
import { platformApi } from '../../lib/platform-api';
import { AuditList } from './AuditList';
import { LogoUpload } from './LogoUpload';
import { TenantAiCard } from './TenantAiCard';
import {
  StatusBadge,
  TempPasswordCard,
  fieldErrorsFrom,
  platformError,
  useLocalName,
} from './shared';

const keyOf = (id: string) => ['platform', 'tenant', id] as const;

function InfoForm({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const init = {
    nameAr: tenant.nameAr,
    nameEn: tenant.nameEn,
    vatNumber: tenant.vatNumber ?? '',
    crNumber: tenant.crNumber ?? '',
    receiptFooterAr: tenant.receiptFooterAr ?? '',
    receiptFooterEn: tenant.receiptFooterEn ?? '',
  };
  const [f, setF] = useState(init);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = updatePlatformTenantBodySchema.safeParse({
      version: tenant.version,
      nameAr: f.nameAr,
      nameEn: f.nameEn,
      vatNumber: f.vatNumber,
      crNumber: f.crNumber.trim() === '' ? null : f.crNumber,
      receiptFooterAr: f.receiptFooterAr.trim() === '' ? null : f.receiptFooterAr,
      receiptFooterEn: f.receiptFooterEn.trim() === '' ? null : f.receiptFooterEn,
    });
    if (!parsed.success) {
      setErrs(fieldErrorsFrom(t as never, parsed.error));
      return;
    }
    setErrs({});
    setBusy(true);
    setError(null);
    try {
      const res = await platformApi.updateTenant(tenant.id, parsed.data);
      qc.setQueryData(keyOf(tenant.id), res);
      void qc.invalidateQueries({ queryKey: ['platform', 'tenants'] });
      toast.success({ key: 'platform.detail.saved' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const inp = (k: keyof typeof f, label: string, dir?: 'ltr') => (
    <Input id={`e-${k}`} label={label} dir={dir} value={f[k]} error={errs[k]} onChange={set(k)} />
  );
  return (
    <Card title={t('platform.detail.info')}>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {inp('nameAr', t('platform.fields.nameAr'))}
          {inp('nameEn', t('platform.fields.nameEn'), 'ltr')}
          {inp('vatNumber', t('platform.fields.vat'), 'ltr')}
          {inp('crNumber', t('platform.fields.cr'), 'ltr')}
          {inp('receiptFooterAr', t('platform.fields.footerAr'))}
          {inp('receiptFooterEn', t('platform.fields.footerEn'), 'ltr')}
        </div>
        <dl className="grid gap-1 text-sm text-ink-soft sm:grid-cols-2">
          <div>
            {t('platform.fields.slug')}: <bdi dir="ltr">{tenant.slug}</bdi>
          </div>
          <div>
            {t('platform.fields.timezone')}: <bdi dir="ltr">{tenant.timezone}</bdi>
          </div>
        </dl>
        {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
        <div>
          <Button type="submit" disabled={busy} className="max-sm:w-full">
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function StatusCard({ tenant }: { tenant: PlatformTenantDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [errs, setErrs] = useState<{ reason?: string; name?: string }>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const suspended = tenant.status === 'suspended';

  const done = (res: PlatformTenantDetail) => {
    qc.setQueryData(keyOf(tenant.id), res);
    void qc.invalidateQueries({ queryKey: ['platform', 'tenants'] });
    void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
  };
  const close = () => {
    setOpen(false);
    setReason('');
    setConfirmName('');
    setErrs({});
    setError(null);
  };
  const suspend = async () => {
    const e: typeof errs = {};
    if (reason.trim().length < 3) e.reason = t('platform.suspend.reasonRequired');
    const n = confirmName.trim().toLowerCase();
    if (n !== tenant.nameEn.toLowerCase() && n !== tenant.nameAr.toLowerCase())
      e.name = t('platform.suspend.nameMismatch');
    setErrs(e);
    if (e.reason || e.name) return;
    setBusy(true);
    setError(null);
    try {
      done(await platformApi.suspend(tenant.id, reason.trim()));
      close();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const reactivate = async () => {
    setBusy(true);
    setError(null);
    try {
      done(await platformApi.reactivate(tenant.id));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('platform.detail.statusCard')}>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={tenant.status} />
        {suspended && tenant.suspendedAt && <DateTime iso={tenant.suspendedAt} />}
      </div>
      {suspended && tenant.suspendedReason && (
        <p className="mt-3 text-base">
          <span className="font-medium">{t('platform.suspend.reason')}: </span>
          {tenant.suspendedReason}
        </p>
      )}
      <div className="mt-4">
        {suspended ? (
          <Button disabled={busy} onClick={() => void reactivate()} className="max-sm:w-full">
            {t('platform.detail.reactivate')}
          </Button>
        ) : (
          <Button variant="danger-outline" onClick={() => setOpen(true)} className="max-sm:w-full">
            {t('platform.detail.suspend')}
          </Button>
        )}
      </div>
      {suspended && error != null && (
        <div className="mt-3">
          <Alert tone="danger">{platformError(t, error)}</Alert>
        </div>
      )}
      <Dialog
        open={open}
        onClose={close}
        busy={busy}
        title={t('platform.suspend.title')}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => void suspend()}>
              {busy ? t('common.saving') : t('platform.suspend.confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-lg">{t('platform.suspend.body')}</p>
          <Textarea
            id="suspend-reason"
            label={t('platform.suspend.reason')}
            value={reason}
            error={errs.reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Input
            id="suspend-name"
            label={t('platform.suspend.typeName', { name: tenant.nameEn })}
            value={confirmName}
            error={errs.name}
            onChange={(e) => setConfirmName(e.target.value)}
          />
          {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
        </div>
      </Dialog>
    </Card>
  );
}

function OwnerRow({ tenantId, owner }: { tenantId: string; owner: PlatformOwnerDto }) {
  const { t } = useTranslation();
  const name = useLocalName();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once-only secret: component state, cleared on close/unmount.
  const [secret, setSecret] = useState<{
    password: string;
    expiresAt: string;
    email: string;
  } | null>(null);

  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await platformApi.resetOwnerPassword(tenantId, owner.id);
      setSecret({
        password: r.temporaryPassword,
        expiresAt: r.temporaryPasswordExpiresAt,
        email: r.email,
      });
      setConfirm(false);
    } catch (err) {
      setError(platformError(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-testid="owner-row">
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-bold">{name(owner)}</p>
        <p className="text-sm text-ink-soft [overflow-wrap:anywhere]">
          <bdi dir="ltr">{owner.email}</bdi>
        </p>
        <div className="mt-1 flex flex-wrap gap-2">
          {!owner.isActive && <Badge tone="gray">{t('platform.owner.inactive')}</Badge>}
          {owner.mustChangePassword && <Badge tone="sand">{t('platform.owner.mustChange')}</Badge>}
        </div>
      </div>
      {owner.email && (
        <Button variant="outline" onClick={() => setConfirm(true)} className="max-sm:w-full">
          {t('platform.owner.reset')}
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        title={t('platform.owner.resetTitle')}
        body={t('platform.owner.resetBody', { email: owner.email })}
        confirmLabel={t('platform.owner.reset')}
        busy={busy}
        error={error}
        onConfirm={() => void reset()}
        onClose={() => {
          setConfirm(false);
          setError(null);
        }}
      />
      <Dialog
        open={secret !== null}
        onClose={() => setSecret(null)}
        title={t('platform.temp.title')}
        footer={<Button onClick={() => setSecret(null)}>{t('platform.temp.done')}</Button>}
      >
        {secret && (
          <TempPasswordCard
            email={secret.email}
            password={secret.password}
            expiresAt={secret.expiresAt}
          />
        )}
      </Dialog>
    </li>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-2xl bg-ivory p-3">
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="text-xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

function UsageCard({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['platform', 'usage', id], queryFn: () => platformApi.usage(id) });
  return (
    <Card title={t('platform.usage.title')}>
      {q.isError ? (
        <Alert tone="danger">{platformError(t, q.error)}</Alert>
      ) : !q.data ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label={t('platform.usage.branches')}
              value={`${q.data.branches.active}/${q.data.branches.active + q.data.branches.inactive}`}
            />
            <Stat
              label={t('platform.usage.devices')}
              value={q.data.devices.pos + q.data.devices.kds}
            />
            <Stat label={t('platform.usage.users')} value={q.data.users.active} />
            <Stat label={t('platform.usage.invoices')} value={q.data.invoices30d} />
          </div>
          <dl className="mt-4 grid gap-1 text-sm text-ink-soft sm:grid-cols-3">
            {(
              [
                ['lastDeviceSeenAt', q.data.lastDeviceSeenAt],
                ['lastPushAt', q.data.lastPushAt],
                ['lastOwnerLoginAt', q.data.lastOwnerLoginAt],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                {t(`platform.usage.${k}`)}: {v ? <DateTime iso={v} /> : t('common.none')}
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  );
}

function TenantAudit({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['platform', 'audit', 'tenant', id],
    queryFn: () => platformApi.audit({ tenantId: id, limit: 10 }),
  });
  return (
    <Card title={t('platform.detail.audit')}>
      {q.isError ? (
        <Alert tone="danger">{platformError(t, q.error)}</Alert>
      ) : !q.data ? (
        <Skeleton className="h-24" />
      ) : q.data.items.length === 0 ? (
        <p className="text-ink-soft">{t('platform.audit.empty')}</p>
      ) : (
        <>
          <AuditList items={q.data.items} />
          <Link
            to={`/platform/audit?tenantId=${id}`}
            className="mt-3 inline-flex min-h-12 items-center font-medium text-primary"
          >
            {t('platform.detail.allAudit')}
          </Link>
        </>
      )}
    </Card>
  );
}

export function TenantDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const name = useLocalName();
  const q = useQuery({ queryKey: keyOf(id), queryFn: () => platformApi.tenant(id) });

  if (q.isError)
    return (
      <Alert
        tone="danger"
        action={
          <Button variant="outline" onClick={() => void q.refetch()}>
            {t('common.retry')}
          </Button>
        }
      >
        {platformError(t, q.error)}
      </Alert>
    );
  if (!q.data) return <Skeleton className="h-64 rounded-3xl" />;
  const tenant = q.data;

  return (
    <>
      <PageHeader
        title={name(tenant)}
        subtitle={tenant.slug}
        actions={<StatusBadge status={tenant.status} />}
      />
      <div className="flex flex-col gap-4">
        <StatusCard tenant={tenant} />
        <InfoForm key={tenant.version} tenant={tenant} />
        <Card title={t('platform.logo.title')}>
          <LogoUpload
            tenantId={tenant.id}
            logoUrl={tenant.logoUrl}
            onDone={(d) => qc.setQueryData(keyOf(id), d)}
          />
        </Card>
        <Card title={t('platform.detail.owners')}>
          <ul className="divide-y divide-line">
            {tenant.owners.map((o) => (
              <OwnerRow key={o.id} tenantId={tenant.id} owner={o} />
            ))}
          </ul>
        </Card>
        <UsageCard id={tenant.id} />
        <TenantAiCard tenantId={tenant.id} />
        <TenantAudit id={tenant.id} />
      </div>
    </>
  );
}
