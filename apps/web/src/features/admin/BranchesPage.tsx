import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BranchAdminDto } from '@diyaf/shared';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ListCard, ListCards } from '../../components/ui/ListCard';
import { PageHeader } from '../../components/ui/PageHeader';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { useBreakpoint } from '../../lib/breakpoints';
import { useBranches, useIsTenantWide } from '../../lib/branch-scope';
import { branchErrorMessage, errorMessage } from '../../lib/errors';
import { toast } from '../../stores/toast-store';
import { BranchForm } from './BranchForm';
import { useBranchWrites } from './data';
import { LoadState, useName, useOtherName } from './shared';

/**
 * Branches (M13, §19.7). Tenant-wide owner/admin: list, create, edit, deactivate / reactivate (the
 * server refuses the last active branch and one with live devices or open shifts: the 409 reasons
 * are shown in the confirm dialog). A branch-bound admin gets one edit form for its own branch.
 */
export function BranchesPage() {
  const { t } = useTranslation();
  const tenantWide = useIsTenantWide();
  const q = useBranches();

  if (!tenantWide) {
    const own = q.data?.[0];
    return (
      <div>
        <div className="mx-auto max-w-3xl">
          <PageHeader title={t('branches.ownTitle')} subtitle={t('branches.ownSubtitle')} />
          <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
          {own && (
            <BranchForm key={`${own.id}-${own.version}`} branch={own} inline onClose={() => {}} />
          )}
        </div>
      </div>
    );
  }
  return <TenantBranches />;
}

function TenantBranches() {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const phone = useBreakpoint() === 'phone';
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
      <ConfirmDialog
        open={target !== null}
        title={t('branches.deactivateTitle')}
        body={t('branches.deactivateBody', { name: target ? nameOf(target) : '' })}
        confirmLabel={t('branches.deactivate')}
        busy={writes.update.isPending}
        error={error}
        onConfirm={() => void confirmDeactivate()}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
