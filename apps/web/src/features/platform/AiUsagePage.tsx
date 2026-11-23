import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  formatUsdMicros,
  platformAiUsageQuerySchema,
  usageMonthSchema,
  type AiUsageGroupBy,
  type AiUsageCounters,
  type PlatformAiUsageRow,
} from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PageHeader, Tabs } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { platformAiApi, platformAiKeys } from './ai-api';
import { platformError, useLocalName } from './shared';

/** Cost as the console shows it: 2 decimals, 4 below $0.01 (ARCHITECTURE §21.9). */
export function usageCost(micros: number): string {
  return formatUsdMicros(micros, { decimals: micros > 0 && micros < 10_000 ? 4 : 2 });
}

const grouped = (n: number) => new Intl.NumberFormat('en-US').format(n);

/** This month in Riyadh (UTC+3, no DST): 'YYYY-MM'. */
export function currentUsageMonth(now = new Date()): string {
  return new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 7);
}

const GROUPS: AiUsageGroupBy[] = ['tenant', 'model', 'month'];

function Num({ n }: { n: number }) {
  return (
    <bdi dir="ltr" className="tabular-nums">
      {grouped(n)}
    </bdi>
  );
}

function CounterCells({ c }: { c: AiUsageCounters }) {
  return (
    <>
      <Td align="end">
        <Num n={c.requests} />
      </Td>
      <Td align="end">
        <Num n={c.calls} />
      </Td>
      <Td align="end">
        <Num n={c.errors} />
      </Td>
      <Td align="end">
        <Num n={c.inputTokens} />
      </Td>
      <Td align="end">
        <Num n={c.cachedInputTokens} />
      </Td>
      <Td align="end">
        <Num n={c.outputTokens} />
      </Td>
      <Td align="end">
        <bdi dir="ltr" className="font-bold tabular-nums">
          {usageCost(c.costMicros)}
        </bdi>
      </Td>
    </>
  );
}

function RowLabel({ row, by }: { row: PlatformAiUsageRow; by: AiUsageGroupBy }) {
  const name = useLocalName();
  if (by === 'tenant' && row.tenant)
    return (
      <Link to={`/platform/tenants/${row.tenant.id}`} className="font-medium text-primary">
        {name(row.tenant)}
      </Link>
    );
  if (by === 'model' && row.model)
    return (
      <span>
        <span className="font-medium">{row.model.displayName}</span>{' '}
        <span className="text-sm text-ink-soft">{row.model.providerName}</span>
      </span>
    );
  if (by === 'month' && row.month) return <bdi dir="ltr">{row.month}</bdi>;
  return <span className="text-ink-soft">—</span>;
}

export function AiUsagePage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const month = currentUsageMonth();
  const from = usageMonthSchema.safeParse(params.get('from')).data ?? month;
  const to = usageMonthSchema.safeParse(params.get('to')).data ?? month;
  const groupBy: AiUsageGroupBy = GROUPS.includes(params.get('groupBy') as AiUsageGroupBy)
    ? (params.get('groupBy') as AiUsageGroupBy)
    : 'tenant';
  const tenantId = params.get('tenantId') ?? undefined;

  const set = (patch: Record<string, string | undefined>) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        return n;
      },
      { replace: true },
    );

  const parsed = platformAiUsageQuerySchema.safeParse({ from, to, groupBy, tenantId });
  const rangeError = parsed.success
    ? null
    : parsed.error.issues[0]?.message === 'range_too_long'
      ? t('platform.ai.usage.rangeTooLong')
      : t('platform.ai.usage.fromAfterTo');
  const q = useQuery({
    queryKey: [...platformAiKeys.usage, from, to, groupBy, tenantId ?? null],
    enabled: parsed.success,
    queryFn: () => platformAiApi.usage(parsed.data!),
  });

  return (
    <>
      <PageHeader title={t('platform.ai.usage.title')} subtitle={t('platform.ai.usage.subtitle')} />
      <div className="mb-4 flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            id="usage-from"
            type="month"
            dir="ltr"
            label={t('platform.ai.usage.from')}
            value={from}
            onChange={(e) => set({ from: e.target.value })}
          />
          <Input
            id="usage-to"
            type="month"
            dir="ltr"
            label={t('platform.ai.usage.to')}
            value={to}
            onChange={(e) => set({ to: e.target.value })}
          />
        </div>
        <Tabs
          label={t('platform.ai.usage.groupBy')}
          value={groupBy}
          onChange={(v) => set({ groupBy: v })}
          tabs={GROUPS.map((g) => ({ id: g, label: t(`platform.ai.usage.by.${g}`) }))}
        />
        {tenantId && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-ink-soft">{t('platform.ai.usage.filteredByTenant')}</span>
            <Button variant="ghost" onClick={() => set({ tenantId: undefined })}>
              {t('common.clearFilters')}
            </Button>
          </div>
        )}
      </div>
      {rangeError && <Alert tone="danger">{rangeError}</Alert>}
      {!rangeError && q.isError && (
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
      )}
      {!rangeError && !q.data && !q.isError && <Skeleton className="h-48 rounded-3xl" />}
      {!rangeError && q.data && (
        <Table>
          <thead>
            <tr>
              <Th>{t(`platform.ai.usage.by.${groupBy}`)}</Th>
              <Th align="end">{t('platform.ai.usage.requests')}</Th>
              <Th align="end">{t('platform.ai.usage.calls')}</Th>
              <Th align="end">{t('platform.ai.usage.errors')}</Th>
              <Th align="end">{t('platform.ai.usage.inputTokens')}</Th>
              <Th align="end">{t('platform.ai.usage.cachedTokens')}</Th>
              <Th align="end">{t('platform.ai.usage.outputTokens')}</Th>
              <Th align="end">{t('platform.ai.usage.cost')}</Th>
            </tr>
          </thead>
          <tbody>
            {q.data.rows.length === 0 && (
              <Tr>
                <Td colSpan={8} className="text-center text-ink-soft">
                  {t('platform.ai.usage.empty')}
                </Td>
              </Tr>
            )}
            {q.data.rows.map((r, i) => (
              <Tr key={`${r.tenant?.id ?? r.model?.id ?? r.month ?? ''}-${i}`} data-testid="usage-row">
                <Td>
                  <RowLabel row={r} by={groupBy} />
                </Td>
                <CounterCells c={r} />
              </Tr>
            ))}
            <Tr className="bg-ivory/60 font-bold" data-testid="usage-totals">
              <Td>{t('platform.ai.usage.totals')}</Td>
              <CounterCells c={q.data.totals} />
            </Tr>
          </tbody>
        </Table>
      )}
    </>
  );
}
