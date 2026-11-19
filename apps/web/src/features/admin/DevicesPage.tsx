import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { Button } from '../../components/ui/Button';
import { formatDateTime } from '../../lib/format';
import { errorMessage } from '../../lib/errors';
import type { DeviceDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useDevices, useRevokeDevice, useStations } from './data';
import { LoadState, useName } from './shared';

const addLink =
  'inline-flex min-h-12 items-center rounded-2xl bg-primary px-6 text-lg font-medium text-white active:bg-primary-dark';

export function DevicesPage() {
  const { t, i18n } = useTranslation();
  const nameOf = useName();
  const q = useDevices();
  const stations = useStations();
  const revoke = useRevokeDevice();
  const [target, setTarget] = useState<DeviceDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stationName = (id: string | null) => {
    const s = id ? stations.data?.find((x) => x.id === id) : undefined;
    return s ? nameOf(s) : '—';
  };

  const confirm = async () => {
    if (!target) return;
    try {
      await revoke.mutateAsync(target.id);
      toast.success(t('devices.revoked'));
      setTarget(null);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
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
      {q.data && q.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>{t('devices.code')}</Th>
              <Th>{t('fields.name')}</Th>
              <Th>{t('devices.type')}</Th>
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
                <Td>{stationName(d.stationId)}</Td>
                <Td className="text-sm text-ink-soft">
                  {d.lastSeenAt ? formatDateTime(d.lastSeenAt, i18n.language) : t('devices.never')}
                </Td>
                <Td>
                  <Badge tone={d.revokedAt ? 'danger' : 'green'}>
                    {t(d.revokedAt ? 'devices.revokedBadge' : 'devices.activeBadge')}
                  </Badge>
                </Td>
                <Td>
                  {!d.revokedAt && (
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        className="px-4 text-danger active:bg-danger/10"
                        aria-label={`${t('devices.revoke')}: ${d.name}`}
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
        body={t('devices.revokeBody', { name: target?.name ?? '', code: target?.code ?? '' })}
        confirmLabel={t('devices.revoke')}
        busy={revoke.isPending}
        error={error}
        onConfirm={() => void confirm()}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
