import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  aiCapMicrosSchema,
  formatUsdMicros,
  parseUsdToMicros,
  type PlatformAiConfig,
  type PlatformTenantAi,
} from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card } from '../../components/ui/PageHeader';
import { Skeleton } from '../../components/ui/Skeleton';
import { Switch } from '../../components/ui/Switch';
import { toast } from '../../stores/toast-store';
import { platformAiApi, platformAiKeys, usdInputText } from './ai-api';
import { ModelSelect } from './AiSettingsPage';
import { usageCost } from './AiUsagePage';
import { platformError } from './shared';

function TenantAiForm({ tenantId, data, config }: { tenantId: string; data: PlatformTenantAi; config: PlatformAiConfig }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const c = data.config;
  const [f, setF] = useState({
    enabled: c?.enabled ?? data.effective.enabled,
    modelId: c?.modelId ?? '',
    cap: c?.monthlyCapMicros != null ? usdInputText(c.monthlyCapMicros) : '',
    insightEnabled: c?.insightEnabled ?? data.effective.insightEnabled,
  });
  const [capError, setCapError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const defaultModel = config.providers
    .flatMap((p) => p.models)
    .find((m) => m.id === config.settings.defaultModelId);

  const save = async () => {
    let cap: number | null = null;
    if (f.cap.trim() !== '') {
      cap = parseUsdToMicros(f.cap);
      if (cap === null || !aiCapMicrosSchema.safeParse(cap).success) {
        setCapError(t('platform.ai.errors.invalid_cap'));
        return;
      }
    }
    setCapError(null);
    setBusy(true);
    setError(null);
    try {
      const res = await platformAiApi.putTenantAi(tenantId, {
        version: c?.version ?? null,
        enabled: f.enabled,
        modelId: f.modelId || null,
        monthlyCapMicros: cap,
        insightEnabled: f.insightEnabled,
      });
      qc.setQueryData(platformAiKeys.tenant(tenantId), res);
      void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
      toast.success({ key: 'platform.ai.saved' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const m = data.month;
  const e = data.effective;
  const pct = Math.floor(m.usedBp / 100);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2" data-testid="tenant-ai-effective">
        {e.ready ? (
          <Badge tone="green">{t('platform.ai.tenant.ready')}</Badge>
        ) : (
          <Badge tone="sand">
            {e.enabled
              ? t(`platform.ai.tenant.reason.${e.notReadyReason ?? 'no_model'}`)
              : t('platform.ai.tenant.off')}
          </Badge>
        )}
        {e.model && (
          <span className="text-sm text-ink-soft">
            {e.model.providerName} · {e.model.displayName}
          </span>
        )}
      </div>

      <Switch
        id="tenant-ai-enabled"
        label={t('platform.ai.tenant.enabled')}
        checked={f.enabled}
        onChange={(v) => setF((p) => ({ ...p, enabled: v }))}
      />
      <ModelSelect
        id="tenant-ai-model"
        label={t('platform.ai.tenant.model')}
        config={config}
        value={f.modelId}
        onChange={(v) => setF((p) => ({ ...p, modelId: v }))}
        emptyLabel={t('platform.ai.tenant.defaultModel', {
          model: defaultModel?.displayName ?? t('common.none'),
        })}
      />
      <Input
        id="tenant-ai-cap"
        label={t('platform.ai.tenant.cap')}
        hint={t('platform.ai.tenant.capHint')}
        dir="ltr"
        inputMode="decimal"
        suffix="USD"
        placeholder={formatUsdMicros(config.settings.defaultMonthlyCapMicros, { decimals: 2 }).replace('$', '')}
        value={f.cap}
        error={capError}
        onChange={(ev) => setF((p) => ({ ...p, cap: ev.target.value }))}
      />
      <Switch
        id="tenant-ai-insight"
        label={t('platform.ai.tenant.insight')}
        checked={f.insightEnabled}
        onChange={(v) => setF((p) => ({ ...p, insightEnabled: v }))}
      />

      <div className="rounded-2xl bg-ivory p-4" data-testid="tenant-ai-month">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-medium">{t('platform.ai.tenant.thisMonth', { month: m.month })}</p>
          <bdi dir="ltr" className="font-bold tabular-nums">
            {usageCost(m.costMicros)} / {usageCost(e.monthlyCapMicros)}
          </bdi>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={t('platform.ai.tenant.percent', { pct })}
          className="mt-2 h-3 rounded-full bg-line/60"
        >
          <div
            className={`h-3 rounded-full ${m.state === 'ok' ? 'bg-primary' : m.state === 'warning' ? 'bg-sand' : 'bg-danger'}`}
            style={{ width: `${Math.max(m.usedBp > 0 ? 2 : 0, pct)}%` }}
          />
        </div>
        <p className="mt-2 text-sm text-ink-soft">
          {t('platform.ai.tenant.percent', { pct })} · {t('platform.ai.usage.requests')}:{' '}
          <bdi dir="ltr">{m.requests}</bdi> · {t('platform.ai.tenant.tokens')}:{' '}
          <bdi dir="ltr">{new Intl.NumberFormat('en-US').format(m.inputTokens + m.outputTokens)}</bdi>
        </p>
        <Link
          to={`/platform/ai/usage?tenantId=${tenantId}&groupBy=month&from=${m.month}&to=${m.month}`}
          className="mt-1 inline-flex min-h-12 items-center font-medium text-primary"
        >
          {t('platform.ai.tenant.viewUsage')}
        </Link>
      </div>

      {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
      <div>
        <Button busy={busy} onClick={() => void save()} className="max-sm:w-full">
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </div>
  );
}

/** AI card of the tenant detail page (ARCHITECTURE §21.9). */
export function TenantAiCard({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation();
  const tenant = useQuery({
    queryKey: platformAiKeys.tenant(tenantId),
    queryFn: () => platformAiApi.tenantAi(tenantId),
  });
  const config = useQuery({ queryKey: platformAiKeys.config, queryFn: platformAiApi.config });
  const err = tenant.error ?? config.error;
  return (
    <Card title={t('platform.ai.tenant.title')}>
      {err ? (
        <Alert tone="danger">{platformError(t, err)}</Alert>
      ) : !tenant.data || !config.data ? (
        <Skeleton className="h-40" />
      ) : (
        <TenantAiForm
          // Re-seed the inputs when the saved version changes.
          key={tenant.data.config?.version ?? 0}
          tenantId={tenantId}
          data={tenant.data}
          config={config.data}
        />
      )}
    </Card>
  );
}
