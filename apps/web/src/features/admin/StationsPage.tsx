import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import type { StationDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { adminKeys, useStationWrites, useStations } from './data';
import {
  DeleteDialog,
  LoadState,
  nextSortOrder,
  NameSortDialog,
  RowActions,
  useDeleteFlow,
  useName,
  useOtherName,
} from './shared';

export function StationsPage() {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const qc = useQueryClient();
  const q = useStations();
  const writes = useStationWrites();
  const [editing, setEditing] = useState<StationDto | 'new' | null>(null);
  const del = useDeleteFlow<StationDto>(writes.remove, 'stations.deleted');

  return (
    <div>
      <PageHeader
        title={t('pages.stations')}
        subtitle={t('stations.subtitle')}
        primaryAction={{
          label: t('stations.new'),
          onClick: () => setEditing('new'),
          hideOnPhone: q.data?.length === 0,
        }}
      />
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.length === 0 && (
        <EmptyState
          title={t('stations.emptyTitle')}
          body={t('stations.emptyBody')}
          action={<Button onClick={() => setEditing('new')}>{t('stations.new')}</Button>}
        />
      )}
      {q.data && q.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>{t('fields.name')}</Th>
              <Th>{t('fields.sortOrder')}</Th>
              <Th>
                <span className="sr-only">{t('common.actions')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((s) => (
              <Tr key={s.id}>
                <Td>
                  <div className="text-lg font-medium">{nameOf(s)}</div>
                  <div className="text-sm text-ink-soft">{otherOf(s)}</div>
                </Td>
                <Td>
                  <bdi dir="ltr">{s.sortOrder}</bdi>
                </Td>
                <Td>
                  <RowActions
                    onEdit={() => setEditing(s)}
                    onDelete={() => del.ask(s)}
                    editLabel={`${t('common.edit')}: ${nameOf(s)}`}
                    deleteLabel={`${t('common.delete')}: ${nameOf(s)}`}
                  />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {editing && (
        <NameSortDialog
          title={t(editing === 'new' ? 'stations.new' : 'stations.edit')}
          record={editing === 'new' ? undefined : editing}
          nextSort={nextSortOrder(q.data ?? [])}
          onClose={() => setEditing(null)}
          onReload={() => void qc.invalidateQueries({ queryKey: adminKeys.stations })}
          onSave={async (v) => {
            if (editing === 'new') await writes.create.mutateAsync(v);
            else
              await writes.update.mutateAsync({
                id: editing.id,
                body: { ...v, version: editing.version },
              });
            toast.success({ key: editing === 'new' ? 'stations.created' : 'stations.updated' });
          }}
        />
      )}
      <DeleteDialog
        flow={del}
        title={t('stations.deleteTitle')}
        body={t('stations.deleteBody', { name: del.target ? nameOf(del.target) : '' })}
      />
    </div>
  );
}
