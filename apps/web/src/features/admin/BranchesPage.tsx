import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { BranchAdminDto, DeviceAdminDto } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ListCard, ListCards } from '../../components/ui/ListCard';
import { PageHeader } from '../../components/ui/PageHeader';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { useBreakpoint } from '../../lib/breakpoints';
import { request } from '../../lib/api-client';
import { setBranchScope, useBranches, useIsTenantWide } from '../../lib/branch-scope';
import { branchErrorMessage, errorMessage } from '../../lib/errors';
import { toast } from '../../stores/toast-store';
import { FormLayout } from '../../components/layout/FormLayout';
import { BranchForm } from './BranchForm';
import { useBranchWrites } from './data';
import { LoadState, useName, useOtherName } from './shared';

const STALE_REPORT_MS = 10 * 60 * 1000;

/**
 * Devices of the branch about to be deactivated (#160): they are blocked, not refused, so this is a
 * warning only. A failed or slow fetch never blocks the dialog.
 */
function useBranchDevices(branchId: string | null) {
  return useQuery({
    queryKey: ['admin', 'devices', 'branch', branchId],
    enabled: branchId !== null,
    retry: false,
    // Impure clock read lives in the query layer, not in render.
    select: (items: DeviceAdminDto[]) =>
      items
        .filter((d) => d.revokedAt === null)
        .map((d) => ({ d, risk: deviceRisk(d, Date.now()) })),
    queryFn: async () =>
      (
        await request<{ items: DeviceAdminDto[] }>(`/devices?branchId=${branchId}`, {
          auth: 'user',
        })
      ).items,
  });
}

/** A device that may hold unsynced sales: ops reported > 0, or no report / a report older than 10 min (as #62). */
function deviceRisk(d: DeviceAdminDto, now: number): 'pending' | 'unknown' | null {
  if ((d.pendingOps ?? 0) > 0) return 'pending';
  const at = d.pendingReportedAt ? Date.parse(d.pendingReportedAt) : NaN;
  if (Number.isNaN(at) || now - at > STALE_REPORT_MS) return 'unknown';
  return null;
}

function DeactivateDialog({
  branch,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  branch: BranchAdminDto | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const devices = useBranchDevices(branch?.id ?? null);
  const live = devices.data ?? [];
  const risky = live.flatMap(({ d, risk }) => (risk ? [{ d, r: risk }] : []));
  return (
    <Dialog
      open={branch !== null}
      onClose={onClose}
      title={t('branches.deactivateTitle')}
      busy={busy}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? t('common.saving') : t('branches.deactivate')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-lg leading-relaxed text-ink">
          {t('branches.deactivateBody', { name: branch ? nameOf(branch) : '' })}
        </p>
        <Alert tone="warn">{t('branches.deactivateBlocked')}</Alert>
        {live.length > 0 && (
          <div data-testid="deactivate-devices" className="flex flex-col gap-2">
            <p className="text-base font-medium">
              {t('branches.deactivateDevices', { count: live.length })}
            </p>
            {risky.length > 0 && (
              <>
                <ul className="list-disc ps-6 text-base">
                  {risky.map(({ d, r }) => (
                    <li key={d.id}>
                      {r === 'pending'
                        ? t('branches.deactivateDevicePending', {
                            name: d.name,
                            count: d.pendingOps ?? 0,
                          })
                        : t('branches.deactivateDeviceUnknown', { name: d.name })}
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-ink-soft">{t('branches.deactivateSalesSafe')}</p>
              </>
            )}
          </div>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * Branches (M13, §19.7). Tenant-wide owner/admin: list, create, edit, deactivate / reactivate (the
 * server refuses the last active branch and one with open shifts (#160: devices are only warned
 * about, they get blocked): the 409 reasons are shown in the confirm dialog). A branch-bound admin gets one edit form for its own branch.
 */
export function BranchesPage() {
  const { t } = useTranslation();
  const tenantWide = useIsTenantWide();
  const q = useBranches();
  const [epoch, setEpoch] = useState(0);

  if (!tenantWide) {
    const own = q.data?.[0];
    return (
      <FormLayout kind="form">
        <PageHeader title={t('branches.ownTitle')} subtitle={t('branches.ownSubtitle')} />
        <LoadState
          isPending={q.isPending}
          error={q.error}
          skeleton="form"
          onRetry={() => void q.refetch()}
        />
        {own && (
          <BranchForm
            key={`${own.id}-${epoch}`}
            branch={own}
            inline
            onClose={() => setEpoch((n) => n + 1)}
          />
        )}
      </FormLayout>
    );
  }
  return <TenantBranches />;
}

function TenantBranches() {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const phone = useBreakpoint() === 'phone';
  const navigate = useNavigate();
  const q = useBranches();
  const writes = useBranchWrites();
  const [editing, setEditing] = useState<BranchAdminDto | 'new' | null>(null);
  const [target, setTarget] = useState<BranchAdminDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reactivate = async (b: BranchAdminDto) => {
    try {
      await writes.update.mutateAsync({ id: b.id, body: { version: b.version, isActive: true } });
      toast.success({ key: 'branches.reactivated' });
    } catch (err) {
      toast.error((tt) => errorMessage(tt, err));
    }
  };

  const confirmDeactivate = async () => {
    if (!target) return;
    try {
      await writes.update.mutateAsync({
        id: target.id,
        body: { version: target.version, isActive: false },
      });
      toast.success({ key: 'branches.deactivated' });
      setTarget(null);
    } catch (err) {
      setError(branchErrorMessage(t, err));
    }
  };

  const askDeactivate = (b: BranchAdminDto) => {
    setError(null);
    setTarget(b);
  };

  const actions = (b: BranchAdminDto) => (
    <>
      <Button
        variant="outline"
        onClick={() => setEditing(b)}
        aria-label={`${t('common.edit')}: ${nameOf(b)}`}
      >
        {t('common.edit')}
      </Button>
      {b.isActive && (
        <Button
          variant="outline"
          aria-label={`${t('branches.openingBalances')}: ${nameOf(b)}`}
          onClick={() => {
            setBranchScope(b.id);
            void navigate('/admin/opening-balances');
          }}
        >
          {t('branches.openingBalances')}
        </Button>
      )}
      {b.isActive ? (
        <Button
          variant="danger-ghost"
          aria-label={`${t('branches.deactivate')}: ${nameOf(b)}`}
          onClick={() => askDeactivate(b)}
        >
          {t('branches.deactivate')}
        </Button>
      ) : (
        <Button
          variant="secondary"
          aria-label={`${t('branches.reactivate')}: ${nameOf(b)}`}
          disabled={writes.update.isPending}
          onClick={() => void reactivate(b)}
        >
          {t('branches.reactivate')}
        </Button>
      )}
    </>
  );

  const badge = (b: BranchAdminDto) => (
    <Badge tone={b.isActive ? 'green' : 'gray'}>
      {t(b.isActive ? 'branches.active' : 'branches.inactive')}
    </Badge>
  );

  return (
    <div>
      <PageHeader
        title={t('branches.title')}
        subtitle={t('branches.subtitle')}
        primaryAction={{
          label: t('branches.new'),
          onClick: () => setEditing('new'),
          hideOnPhone: q.data?.length === 0,
        }}
      />
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.length === 0 && (
        <EmptyState
          title={t('branches.emptyTitle')}
          body={t('branches.emptyBody')}
          action={<Button onClick={() => setEditing('new')}>{t('branches.new')}</Button>}
        />
      )}
      {q.data && q.data.length > 0 && phone && (
        <ListCards ariaLabel={t('branches.title')}>
          {q.data.map((b) => (
            <ListCard
              key={b.id}
              title={nameOf(b)}
              subtitle={
                <>
                  <bdi dir="ltr" className="font-bold text-primary">
                    {b.code}
                  </bdi>
                  {b.city ? ` · ${b.city}` : ''}
                  {b.phone ? ' · ' : ''}
                  {b.phone && <bdi dir="ltr">{b.phone}</bdi>}
                </>
              }
              badges={<>{badge(b)}</>}
              actions={actions(b)}
            />
          ))}
        </ListCards>
      )}
      {q.data && q.data.length > 0 && !phone && (
        <Table>
          <thead>
            <tr>
              <Th>{t('branches.code')}</Th>
              <Th>{t('fields.name')}</Th>
              <Th>{t('settings.city')}</Th>
              <Th>{t('settings.phone')}</Th>
              <Th>{t('devices.status')}</Th>
              <Th>
                <span className="sr-only">{t('common.actions')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((b) => (
              <Tr key={b.id}>
                <Td>
                  <bdi dir="ltr" className="font-bold text-primary">
                    {b.code}
                  </bdi>
                </Td>
                <Td>
                  <div className="text-lg font-medium">{nameOf(b)}</div>
                  <div className="text-sm text-ink-soft">{otherOf(b)}</div>
                </Td>
                <Td>{b.city ?? '—'}</Td>
                <Td>{b.phone ? <bdi dir="ltr">{b.phone}</bdi> : '—'}</Td>
                <Td>{badge(b)}</Td>
                <Td>
                  <div className="flex flex-wrap justify-end gap-2">{actions(b)}</div>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {editing && (
        <BranchForm
          key={editing === 'new' ? 'new' : `${editing.id}-${editing.version}`}
          branch={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      <DeactivateDialog
        branch={target}
        busy={writes.update.isPending}
        error={error}
        onConfirm={() => void confirmDeactivate()}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
