import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { TenantStatus } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { DateTime } from '../../components/ui/DateTime';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { PageHeader, Tabs } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { platformApi } from '../../lib/platform-api';
import { StatusBadge, platformError, useLocalName } from './shared';

type Filter = 'all' | TenantStatus;

export function TenantsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const name = useLocalName();
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Filter>('all');

  useEffect(() => {
    const id = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(id);
  }, [input]);

  const query = useInfiniteQuery({
    queryKey: ['platform', 'tenants', q, status],
    queryFn: ({ pageParam }) =>
      platformApi.tenants({
        q: q || undefined,
        status: status === 'all' ? undefined : status,
        cursor: pageParam,
        limit: 30,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader
        title={t('platform.tenants.title')}
        actions={
          <Button onClick={() => void navigate('/platform/tenants/new')}>
            {t('platform.tenants.new')}
          </Button>
        }
      />
      <div className="mb-4 flex flex-col gap-3">
        <Input
          id="tenant-search"
          type="search"
          label={t('platform.tenants.search')}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <Tabs<Filter>
          label={t('platform.tenants.statusFilter')}
          value={status}
          onChange={setStatus}
          fullWidth
          tabs={[
            { id: 'all', label: t('platform.status.all') },
            { id: 'active', label: t('platform.status.active') },
            { id: 'suspended', label: t('platform.status.suspended') },
          ]}
        />
      </div>
      {query.isError ? (
        <Alert
          tone="danger"
          action={
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t('common.retry')}
            </Button>
          }
        >
          {platformError(t, query.error)}
        </Alert>
      ) : query.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t('app.loading')}>
          <Skeleton className="h-20 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={
            q || status !== 'all' ? t('platform.tenants.noMatch') : t('platform.tenants.empty')
          }
          body={q || status !== 'all' ? undefined : t('platform.tenants.emptyBody')}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                to={`/platform/tenants/${r.id}`}
                data-testid="tenant-row"
                className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 rounded-3xl border border-line bg-white p-4 active:bg-primary-soft"
              >
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-lg font-bold [overflow-wrap:anywhere]">{name(r)}</p>
                  <p className="text-sm text-ink-soft">
                    <bdi dir="ltr">{r.slug}</bdi>
                    {r.ownerEmail && (
                      <>
                        {' · '}
                        <bdi dir="ltr" className="[overflow-wrap:anywhere]">
                          {r.ownerEmail}
                        </bdi>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-sm text-ink-soft">
                  <span>{t('platform.tenants.branches', { count: r.branchCount })}</span>
                  <DateTime iso={r.createdAt} kind="date" />
                  <StatusBadge status={r.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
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
