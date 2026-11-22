import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { Button } from '../../components/ui/Button';
import { ListCard, ListCards } from '../../components/ui/ListCard';
import { DateTime } from '../../components/ui/DateTime';
import { useBreakpoint } from '../../lib/breakpoints';
import { formatDateTimeText } from '../../lib/format';
import { isDemoHistoryDeviceCode } from '@diyaf/shared';
import { useBranches, useShowBranchColumn } from '../../lib/branch-scope';
import { errorMessage } from '../../lib/errors';
import type { DeviceAdminDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useDevices, useRevokeDevice, useStations } from './data';
import { LoadState, useName } from './shared';

const addLink =
  'inline-flex min-h-12 items-center rounded-2xl bg-primary px-6 text-lg font-medium text-white active:bg-primary-dark';

const STALE_REPORT_MS = 10 * 60 * 1000;

function revokeWarning(
  t: TFunction,
  lang: string,
  d: Pick<DeviceAdminDto, 'pendingOps' | 'pendingReportedAt'>,
): string | null {
  const parts: string[] = [];
  const reportedMs = d.pendingReportedAt ? Date.parse(d.pendingReportedAt) : NaN;
  if ((d.pendingOps ?? 0) > 0) {
    parts.push(
      t('devices.pendingWarning', {
        count: d.pendingOps ?? 0,
        at: d.pendingReportedAt ? formatDateTimeText(d.pendingReportedAt, lang) : '—',
      }),
    );
  }
  if (Number.isNaN(reportedMs)) {
    parts.push(t('devices.neverReported'));
  } else if (Date.now() - reportedMs > STALE_REPORT_MS) {
    parts.push(
      t('devices.staleReport', { minutes: Math.floor((Date.now() - reportedMs) / 60_000) }),
    );
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

export function DevicesPage() {
  const { t, i18n } = useTranslation();
  const nameOf = useName();
  const phone = useBreakpoint() === 'phone';
  const q = useDevices();
  const stations = useStations();
  const revoke = useRevokeDevice();
  const showBranch = useShowBranchColumn();
  const branches = useBranches();
  const branchName = (id: string) => {
    const b = branches.data?.find((x) => x.id === id);
    return b ? nameOf(b) : '—';
  };
  const [target, setTarget] = useState<DeviceAdminDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stationName = (id: string | null) => {
    const s = id ? stations.data?.find((x) => x.id === id) : undefined;
    return s ? nameOf(s) : '—';
  };

  // §5.4.13: warn on unsynced ops, on a device that never reported, and on a stale report.
  const warning = target ? revokeWarning(t, i18n.language, target) : null;

  const confirm = async () => {
    if (!target) return;
    try {
      await revoke.mutateAsync(target.id);
      toast.success({ key: 'devices.revoked' });
      setTarget(null);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  };

  return (
    <div>
      <PageHeader
        title={t('pages.devices')}
        subtitle={t('devices.subtitle')}
        actions={
          <Link to="/device-setup" className={addLink}>
            {t('device.title')}
          </Link>
        }
      />
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.length === 0 && (
        <EmptyState
          title={t('devices.emptyTitle')}
          body={t('devices.emptyBody')}
          action={
            <Link to="/device-setup" className={addLink}>
              {t('device.title')}
            </Link>
          }
        />
      )}
      {q.data && q.data.length > 0 && phone && (
        <ListCards ariaLabel={t('pages.devices')}>
          {q.data.map((d) => (
            <ListCard
              key={d.id}
              title={d.name}
              subtitle={
                <>
                  <bdi dir="ltr" className="font-bold text-primary">
                    {d.code}
                  </bdi>{' '}
                  · {showBranch && <>{branchName(d.branchId)} · </>}
                  {stationName(d.stationId)} ·{' '}
                  {d.lastSeenAt ? <DateTime iso={d.lastSeenAt} /> : t('devices.never')}
                </>
              }
              badges={
                <>
                  <Badge tone="sand">{t(`device.${d.type}`)}</Badge>
                  <Badge tone={d.revokedAt ? 'danger' : 'green'}>
                    {t(d.revokedAt ? 'devices.revokedBadge' : 'devices.activeBadge')}
                  </Badge>
                  {isDemoHistoryDeviceCode(d.code) && (
                    <Badge tone="sand">{t('devices.demoHistory')}</Badge>
                  )}
                </>
              }
              actions={
                !d.revokedAt && (
                  <Button
                    variant="danger-ghost"
                    aria-label={t('devices.revokeFor', { name: d.name })}
                    onClick={() => {
                      setError(null);
                      setTarget(d);
                    }}
                  >
                    {t('devices.revoke')}
                  </Button>
                )
              }
            />
          ))}
        </ListCards>
      )}
      {q.data && q.data.length > 0 && !phone && (
        <Table>
          <thead>
            <tr>
              <Th>{t('devices.code')}</Th>
              <Th>{t('fields.name')}</Th>
              <Th>{t('devices.type')}</Th>
              {showBranch && <Th>{t('devices.branch')}</Th>}
              <Th>{t('devices.station')}</Th>
              <Th>{t('devices.lastSeen')}</Th>
              <Th>{t('devices.status')}</Th>
              <Th>
                <span className="sr-only">{t('common.actions')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((d) => (
              <Tr key={d.id}>
                <Td>
                  <bdi dir="ltr" className="font-bold text-primary">
                    {d.code}
                  </bdi>
                </Td>
                <Td>{d.name}</Td>
                <Td>
                  <Badge tone="sand">{t(`device.${d.type}`)}</Badge>
                </Td>
                {showBranch && <Td>{branchName(d.branchId)}</Td>}
                <Td>{stationName(d.stationId)}</Td>
                <Td className="text-sm text-ink-soft">
                  {d.lastSeenAt ? <DateTime iso={d.lastSeenAt} /> : t('devices.never')}
                </Td>
                <Td>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={d.revokedAt ? 'danger' : 'green'}>
                      {t(d.revokedAt ? 'devices.revokedBadge' : 'devices.activeBadge')}
                    </Badge>
                    {isDemoHistoryDeviceCode(d.code) && (
                      <Badge tone="sand">{t('devices.demoHistory')}</Badge>
                    )}
                  </div>
                </Td>
                <Td>
                  {!d.revokedAt && (
                    <div className="flex justify-end">
                      <Button
                        variant="danger-ghost"
                        aria-label={t('devices.revokeFor', { name: d.name })}
                        onClick={() => {
                          setError(null);
                          setTarget(d);
                        }}
                      >
                        {t('devices.revoke')}
                      </Button>
                    </div>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <ConfirmDialog
        open={target !== null}
        title={t('devices.revokeTitle')}
        body={
          <>
            {t('devices.revokeBody', { name: target?.name ?? '', code: target?.code ?? '' })}
            {warning && (
              <span
                role="alert"
                data-testid="pending-warning"
                className="mt-4 block rounded-xl bg-sand-soft px-4 py-3 text-base font-medium text-ink"
              >
                {warning}
              </span>
            )}
          </>
        }
        confirmLabel={warning ? t('devices.revokeAnyway') : t('devices.revoke')}
        busy={revoke.isPending}
        error={error}
        onConfirm={() => void confirm()}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
