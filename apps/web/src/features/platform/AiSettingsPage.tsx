import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  formatUsdMicros,
  parseUsdToMicros,
  aiCapMicrosSchema,
  type AiModelDto,
  type AiPlatformSettingsDto,
  type AiProviderDto,
  type AiVerifyResult,
  type PlatformAiConfig,
} from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { DateTime } from '../../components/ui/DateTime';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { PageHeader, Card } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Skeleton } from '../../components/ui/Skeleton';
import { Switch } from '../../components/ui/Switch';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { bpToPercentInput, parsePercentToBp } from '../../lib/format';
import { toast } from '../../stores/toast-store';
import { platformAiApi, platformAiKeys, usdInputText } from './ai-api';
import { applyProvider, applySettings, removeModel, removeProvider } from './ai-cache';
import { AddProviderDialog, ModelDialog, dependantsMessage } from './AiDialogs';
import { AiKeyDialog } from './AiKeyDialog';
import { platformError } from './shared';

const usd = (m: number, decimals: 2 | 4 | 6 = 6) => formatUsdMicros(m, { decimals });

// ───────────────────────────── defaults ─────────────────────────────

function DefaultsCard({ config }: { config: PlatformAiConfig }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = config.settings;
  const [f, setF] = useState({
    defaultModelId: s.defaultModelId ?? '',
    cap: usdInputText(s.defaultMonthlyCapMicros),
    warn: bpToPercentInput(s.warnThresholdBp),
    newTenantsEnabled: s.newTenantsEnabled,
    defaultInsightEnabled: s.defaultInsightEnabled,
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const out: Record<string, string> = {};
    const cap = parseUsdToMicros(f.cap);
    if (cap === null || !aiCapMicrosSchema.safeParse(cap).success)
      out.cap = t('platform.ai.errors.invalid_cap');
    const warn = parsePercentToBp(f.warn);
    if (warn === null || warn < 1) out.warn = t('platform.ai.errors.invalid_percent');
    setErrs(out);
    if (out.cap || out.warn || cap === null || warn === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await platformAiApi.updateSettings({
        version: s.version,
        defaultModelId: f.defaultModelId || null,
        defaultMonthlyCapMicros: cap,
        warnThresholdBp: warn,
        newTenantsEnabled: f.newTenantsEnabled,
        defaultInsightEnabled: f.defaultInsightEnabled,
      });
      applySettings(qc, res);
      toast.success({ key: 'platform.ai.saved' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('platform.ai.defaults.title')}>
      <div className="flex flex-col gap-4" data-testid="ai-defaults">
        <ModelSelect
          id="ai-default-model"
          label={t('platform.ai.defaults.model')}
          config={config}
          value={f.defaultModelId}
          onChange={(v) => setF((p) => ({ ...p, defaultModelId: v }))}
          emptyLabel={t('platform.ai.defaults.noModel')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id="ai-default-cap"
            label={t('platform.ai.defaults.cap')}
            hint={t('platform.ai.defaults.capHint')}
            dir="ltr"
            inputMode="decimal"
            suffix="USD"
            value={f.cap}
            error={errs.cap}
            onChange={(e) => setF((p) => ({ ...p, cap: e.target.value }))}
          />
          <Input
            id="ai-default-warn"
            label={t('platform.ai.defaults.warn')}
            hint={t('platform.ai.defaults.warnHint')}
            dir="ltr"
            inputMode="decimal"
            suffix="%"
            value={f.warn}
            error={errs.warn}
            onChange={(e) => setF((p) => ({ ...p, warn: e.target.value }))}
          />
        </div>
        <Switch
          id="ai-default-new"
          label={t('platform.ai.defaults.newTenants')}
          checked={f.newTenantsEnabled}
          onChange={(v) => setF((p) => ({ ...p, newTenantsEnabled: v }))}
        />
        <Switch
          id="ai-default-insight"
          label={t('platform.ai.defaults.insight')}
          checked={f.defaultInsightEnabled}
          onChange={(v) => setF((p) => ({ ...p, defaultInsightEnabled: v }))}
        />
        {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
        <div>
          <Button busy={busy} onClick={() => void save()} className="max-sm:w-full">
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** A select of the LIVE models (model and provider enabled), grouped by provider. */
export function ModelSelect({
  id,
  label,
  config,
  value,
  onChange,
  emptyLabel,
  hint,
}: {
  id: string;
  label: string;
  config: Pick<PlatformAiConfig, 'providers'>;
  value: string;
  onChange: (v: string) => void;
  emptyLabel: string;
  hint?: string;
}) {
  const groups = config.providers
    .filter((p) => p.isEnabled)
    .map((p) => ({ p, models: p.models.filter((m) => m.isEnabled) }))
    .filter((g) => g.models.length > 0);
  return (
    <Select id={id} label={label} hint={hint} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {groups.map(({ p, models }) => (
        <optgroup key={p.id} label={p.name}>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

// ───────────────────────────── providers ─────────────────────────────

function KeyChip({ p }: { p: AiProviderDto }) {
  const { t } = useTranslation();
  if (!p.needsKey) return <Badge tone="gray">{t('platform.ai.key.notNeeded')}</Badge>;
  if (!p.key.set) return <Badge tone="sand">{t('platform.ai.key.notSet')}</Badge>;
  return (
    <span
      data-testid="ai-key-chip"
      className="inline-flex flex-wrap items-center gap-x-2 rounded-full bg-primary-soft px-3 py-1 text-sm font-medium text-primary-dark"
    >
      <span>{t('platform.ai.key.set')}</span>
      <bdi dir="ltr" className="tabular-nums">
        ••••{p.key.last4}
      </bdi>
      <span>
        · {t('platform.ai.key.fingerprint')} <bdi dir="ltr">{p.key.fingerprint}</bdi>
      </span>
      {p.key.setAt && (
        <span>
          · <DateTime iso={p.key.setAt} kind="date" />
        </span>
      )}
    </span>
  );
}

function VerifyDialog({ provider, onClose }: { provider: AiProviderDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [modelId, setModelId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AiVerifyResult | null>(null);
  const close = () => {
    setResult(null);
    setError(null);
    setModelId('');
    onClose();
  };
  const run = async () => {
    if (!provider) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await platformAiApi.verify(provider.id, modelId || null));
      void qc.invalidateQueries({ queryKey: platformAiKeys.config });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={provider !== null}
      onClose={close}
      busy={busy}
      title={t('platform.ai.verify.title')}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            {t('common.close')}
          </Button>
          <Button busy={busy} onClick={() => void run()} data-testid="ai-verify-run">
            {t('platform.ai.verify.run')}
          </Button>
        </>
      }
    >
      {provider && (
        <div className="flex flex-col gap-4">
          <p className="text-base text-ink-soft">{t('platform.ai.verify.body', { name: provider.name })}</p>
          <Select
            id="ai-verify-model"
            label={t('platform.ai.verify.model')}
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
          >
            <option value="">{t('platform.ai.verify.anyModel')}</option>
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </Select>
          {result && (
            <Alert tone={result.ok ? 'info' : 'danger'}>
              <span data-testid="ai-verify-result">
                {result.ok
                  ? t('platform.ai.verify.ok', { ms: result.latencyMs })
                  : t('platform.ai.verify.failed', {
                      kind: t(`platform.ai.errorKind.${result.errorKind ?? 'unknown'}`),
                      ms: result.latencyMs,
                    })}
              </span>
            </Alert>
          )}
          {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
        </div>
      )}
    </Dialog>
  );
}

function ModelsTable({
  provider,
  onEdit,
  onDelete,
}: {
  provider: AiProviderDto;
  onEdit: (m: AiModelDto) => void;
  onDelete: (m: AiModelDto) => void;
}) {
  const { t } = useTranslation();
  if (provider.models.length === 0)
    return <p className="text-ink-soft">{t('platform.ai.models.empty')}</p>;
  const num = (m: number) => (
    <bdi dir="ltr" className="tabular-nums">
      {usd(m)}
    </bdi>
  );
  return (
    <Table>
      <thead>
        <tr>
          <Th>{t('platform.ai.models.displayName')}</Th>
          <Th align="end">{t('platform.ai.models.priceInputShort')}</Th>
          <Th align="end">{t('platform.ai.models.priceCachedShort')}</Th>
          <Th align="end">{t('platform.ai.models.priceOutputShort')}</Th>
          <Th align="end">{t('platform.ai.models.maxOutputShort')}</Th>
          <Th>{t('platform.ai.models.reasoning')}</Th>
          <Th align="end">{t('platform.ai.models.overrides')}</Th>
          <Th>
            <span className="sr-only">{t('common.actions')}</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {provider.models.map((m) => (
          <Tr key={m.id} data-testid="ai-model-row">
            <Td>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{m.displayName}</span>
                {m.isDefault && <Badge tone="green">{t('platform.ai.models.default')}</Badge>}
                {!m.isEnabled && <Badge tone="gray">{t('platform.ai.models.disabled')}</Badge>}
              </div>
              <bdi dir="ltr" className="text-sm text-ink-soft">
                {m.modelId}
              </bdi>
            </Td>
            <Td align="end">{num(m.prices.inputMicrosPerM)}</Td>
            <Td align="end">{num(m.prices.cachedInputMicrosPerM)}</Td>
            <Td align="end">{num(m.prices.outputMicrosPerM)}</Td>
            <Td align="end">
              <bdi dir="ltr">{m.maxOutputTokens}</bdi>
            </Td>
            <Td>{m.reasoningEffort ? t(`platform.ai.models.effort.${m.reasoningEffort}`) : '—'}</Td>
            <Td align="end">{m.tenantOverrides}</Td>
            <Td>
              <div className="flex gap-1">
                <Button variant="ghost" onClick={() => onEdit(m)} className="px-3">
                  {t('common.edit')}
                </Button>
                <Button variant="danger-ghost" onClick={() => onDelete(m)} className="px-3">
                  {t('common.delete')}
                </Button>
              </div>
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function ProviderCard({ provider, masterKeyConfigured }: { provider: AiProviderDto; masterKeyConfigured: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [keyFor, setKeyFor] = useState<AiProviderDto | null>(null);
  const [verifyFor, setVerifyFor] = useState<AiProviderDto | null>(null);
  const [confirm, setConfirm] = useState<
    { kind: 'key' } | { kind: 'provider' } | { kind: 'model'; model: AiModelDto } | null
  >(null);
  const [modelDlg, setModelDlg] = useState<{ model: AiModelDto | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const toggle = async (isEnabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      applyProvider(qc, await platformAiApi.updateProvider(provider.id, { version: provider.version, isEnabled }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const doConfirm = async () => {
    if (!confirm) return;
    setBusy(true);
    setConfirmError(null);
    try {
      if (confirm.kind === 'key') applyProvider(qc, await platformAiApi.clearKey(provider.id));
      else if (confirm.kind === 'provider') {
        await platformAiApi.deleteProvider(provider.id);
        removeProvider(qc, provider.id);
      } else {
        await platformAiApi.deleteModel(confirm.model.id);
        removeModel(qc, confirm.model.id);
      }
      void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
      setConfirm(null);
    } catch (err) {
      setConfirmError(dependantsMessage(t, err) ?? platformError(t, err));
    } finally {
      setBusy(false);
    }
  };

  const h = provider.health;
  return (
    <Card>
      <div className="flex flex-col gap-4" data-testid="ai-provider" data-slug={provider.slug}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="text-xl font-bold">{provider.name}</h3>
          <Badge tone="gray">
            <bdi dir="ltr">{provider.slug}</bdi>
          </Badge>
          <Badge tone="sand">{t(`platform.ai.adapters.${provider.adapter}`, { defaultValue: provider.adapter })}</Badge>
          <div className="ms-auto">
            <Switch
              hideLabel
              label={t('platform.ai.providers.enabled')}
              checked={provider.isEnabled}
              disabled={busy}
              onChange={(v) => void toggle(v)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <KeyChip p={provider} />
          {provider.needsKey && provider.key.set && !provider.key.masterKeyAvailable && (
            <span className="w-full">
              <Alert tone="warn">{t('platform.ai.key.masterMissing')}</Alert>
            </span>
          )}
        </div>

        <p className="text-sm text-ink-soft" data-testid="ai-health">
          {t('platform.ai.providers.lastSuccess')}:{' '}
          {h.lastSuccessAt ? <DateTime iso={h.lastSuccessAt} /> : t('common.none')}
          {' · '}
          {t('platform.ai.providers.lastError')}:{' '}
          {h.lastErrorAt ? (
            <>
              <DateTime iso={h.lastErrorAt} />
              {h.lastErrorKind && ` (${t(`platform.ai.errorKind.${h.lastErrorKind}`)})`}
            </>
          ) : (
            t('common.none')
          )}
        </p>

        <div className="flex flex-wrap gap-2">
          {provider.needsKey && (
            <Button variant="outline" onClick={() => setKeyFor(provider)} data-testid="ai-key-open">
              {provider.key.set ? t('platform.ai.key.replace') : t('platform.ai.key.setAction')}
            </Button>
          )}
          {provider.needsKey && provider.key.set && (
            <Button variant="danger-outline" onClick={() => setConfirm({ kind: 'key' })}>
              {t('platform.ai.key.remove')}
            </Button>
          )}
          <Button variant="outline" onClick={() => setVerifyFor(provider)}>
            {t('platform.ai.verify.action')}
          </Button>
          <Button variant="outline" onClick={() => setModelDlg({ model: null })}>
            {t('platform.ai.models.add')}
          </Button>
          <Button variant="danger-ghost" onClick={() => setConfirm({ kind: 'provider' })}>
            {t('platform.ai.providers.delete')}
          </Button>
        </div>
        {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}

        <ModelsTable
          provider={provider}
          onEdit={(m) => setModelDlg({ model: m })}
          onDelete={(m) => setConfirm({ kind: 'model', model: m })}
        />
        {!masterKeyConfigured && provider.needsKey && !provider.key.set && (
          <p className="text-sm text-ink-soft">{t('platform.ai.key.needsMaster')}</p>
        )}
      </div>

      <AiKeyDialog provider={keyFor} onClose={() => setKeyFor(null)} />
      <VerifyDialog provider={verifyFor} onClose={() => setVerifyFor(null)} />
      <ModelDialog
        provider={provider}
        model={modelDlg?.model ?? null}
        open={modelDlg !== null}
        onClose={() => setModelDlg(null)}
      />
      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.kind === 'key'
            ? t('platform.ai.key.removeTitle')
            : confirm?.kind === 'provider'
              ? t('platform.ai.providers.deleteTitle')
              : t('platform.ai.models.deleteTitle')
        }
        body={
          confirm?.kind === 'key'
            ? t('platform.ai.key.removeBody', { name: provider.name })
            : confirm?.kind === 'provider'
              ? t('platform.ai.providers.deleteBody', { name: provider.name })
              : t('platform.ai.models.deleteBody', {
                  name: confirm?.kind === 'model' ? confirm.model.displayName : '',
                })
        }
        confirmLabel={confirm?.kind === 'key' ? t('platform.ai.key.remove') : t('common.delete')}
        busy={busy}
        error={confirmError}
        onConfirm={() => void doConfirm()}
        onClose={() => {
          setConfirm(null);
          setConfirmError(null);
        }}
      />
    </Card>
  );
}

function Banner({ children }: { children: ReactNode }) {
  return <Alert tone="warn">{children}</Alert>;
}

export function AiSettingsPage() {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: platformAiKeys.config, queryFn: platformAiApi.config });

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
  const c = q.data;
  // The defaults form keys on the settings version: a saved or reloaded value resets the inputs.
  const settingsKey: AiPlatformSettingsDto['version'] = c.settings.version;

  return (
    <>
      <PageHeader
        title={t('platform.ai.title')}
        subtitle={t('platform.ai.subtitle')}
        actions={
          <Button variant="outline" onClick={() => setAdding(true)} data-testid="ai-add-provider">
            {t('platform.ai.providers.add')}
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        {!c.masterKey.configured && (
          <Banner>
            <span data-testid="ai-banner-master">{t('platform.ai.banners.masterKey')}</span>
          </Banner>
        )}
        {!c.operatorEnabled && (
          <Banner>
            <span data-testid="ai-banner-operator">{t('platform.ai.banners.operator')}</span>
          </Banner>
        )}
        <DefaultsCard key={settingsKey} config={c} />
        <h2 className="mt-2 text-xl font-bold">{t('platform.ai.providers.title')}</h2>
        {c.providers.length === 0 ? (
          <p className="text-ink-soft">{t('platform.ai.providers.empty')}</p>
        ) : (
          c.providers.map((p) => (
            <ProviderCard key={p.id} provider={p} masterKeyConfigured={c.masterKey.configured} />
          ))
        )}
      </div>
      <AddProviderDialog open={adding} adapters={c.adapters} onClose={() => setAdding(false)} />
    </>
  );
}
