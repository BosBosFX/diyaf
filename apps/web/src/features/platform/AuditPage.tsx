import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery } from '@tanstack/react-query';
import { PLATFORM_AUDIT_ACTIONS } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { PageHeader, Card } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Skeleton } from '../../components/ui/Skeleton';
import { platformApi } from '../../lib/platform-api';
import { AuditList } from './AuditList';
import { platformError } from './shared';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function AuditPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [tenantId, setTenantId] = useState(params.get('tenantId') ?? '');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const filters = {
    tenantId: UUID_RE.test(tenantId.trim()) ? tenantId.trim() : undefined,
    action: action || undefined,
    from: DATE_RE.test(from) ? from : undefined,
    to: DATE_RE.test(to) ? to : undefined,
  };
  const query = useInfiniteQuery({
    queryKey: ['platform', 'audit', filters],
    queryFn: ({ pageParam }) =>
      platformApi.audit({
        ...filters,
        action: filters.action as never,
        cursor: pageParam,
        limit: 30,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title={t('platform.audit.title')} />
      <Card className="mb-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id="audit-tenant"
            dir="ltr"
            label={t('platform.audit.tenantId')}
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
          />
          <Select
            id="audit-action"
            label={t('platform.audit.action')}
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">{t('platform.status.all')}</option>
            {PLATFORM_AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {t(`platform.audit.actions.${a}`, { defaultValue: a })}
              </option>
            ))}
          </Select>
          <Input
            id="audit-from"
            type="date"
            dir="ltr"
            label={t('platform.audit.from')}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Input
            id="audit-to"
            type="date"
            dir="ltr"
            label={t('platform.audit.to')}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      </Card>
      {query.isError ? (
        <Alert tone="danger">{platformError(t, query.error)}</Alert>
      ) : query.isPending ? (
        <Skeleton className="h-40 rounded-3xl" />
      ) : rows.length === 0 ? (
        <EmptyState title={t('platform.audit.empty')} />
      ) : (
        <Card>
          <AuditList items={rows} showTenant />
        </Card>
      )}
      {query.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('platform.tenants.more')}
          </Button>
        </div>
      )}
    </>
  );
}
