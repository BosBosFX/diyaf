import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  AI_REASONING_EFFORTS,
  aiPriceMicrosSchema,
  aiProviderSlugSchema,
  aiWireModelIdSchema,
  nameSchema,
  parseUsdToMicros,
  type AiAdapter,
  type AiModelDto,
  type AiProviderDto,
  type AiReasoningEffort,
} from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Switch } from '../../components/ui/Switch';
import { ApiError } from '../../lib/api-client';
import { platformAiApi, usdInputText } from './ai-api';
import { applyModel, applyProvider } from './ai-cache';
import { platformError } from './shared';

/** Add-provider dialog (slug, name, adapter, optional base URL). */
function ProviderForm({ adapters, onDone }: { adapters: readonly string[]; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ slug: '', name: '', adapter: adapters[0] ?? 'openai', baseUrl: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const out: Record<string, string> = {};
    if (!aiProviderSlugSchema.safeParse(f.slug).success) out.slug = t('platform.ai.errors.invalid_slug');
    if (!nameSchema.safeParse(f.name).success) out.name = t('platform.validation.required');
    const base = f.baseUrl.trim();
    if (base && !/^https:\/\/[^\s/@]+(\/\S*)?$/.test(base))
      out.baseUrl = t('platform.ai.errors.invalid_base_url');
    setErrs(out);
    if (Object.keys(out).length) return;
    setBusy(true);
    setError(null);
    try {
      const p = await platformAiApi.createProvider({
        slug: f.slug.trim().toLowerCase(),
        name: f.name.trim(),
        adapter: f.adapter as AiAdapter,
        baseUrl: base || null,
      });
      applyProvider(qc, p);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form id="ai-provider-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <Input
        id="ai-p-slug"
        label={t('platform.ai.providers.slug')}
        dir="ltr"
        value={f.slug}
        error={errs.slug}
        onChange={(e) => setF((p) => ({ ...p, slug: e.target.value }))}
      />
      <Input
        id="ai-p-name"
        label={t('platform.ai.providers.name')}
        value={f.name}
        error={errs.name}
        onChange={(e) => setF((p) => ({ ...p, name: e.target.value }))}
      />
      <Select
        id="ai-p-adapter"
        label={t('platform.ai.providers.adapter')}
        value={f.adapter}
        onChange={(e) => setF((p) => ({ ...p, adapter: e.target.value }))}
      >
        {adapters.map((a) => (
          <option key={a} value={a}>
            {t(`platform.ai.adapters.${a}`, { defaultValue: a })}
          </option>
        ))}
      </Select>
      <Input
        id="ai-p-base"
        label={t('platform.ai.providers.baseUrl')}
        hint={t('platform.ai.providers.baseUrlHint')}
        dir="ltr"
        value={f.baseUrl}
        error={errs.baseUrl}
        onChange={(e) => setF((p) => ({ ...p, baseUrl: e.target.value }))}
      />
      {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
      <div className="flex justify-end">
        <Button type="submit" busy={busy}>
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </form>
  );
}

export function AddProviderDialog({
  open,
  adapters,
  onClose,
}: {
  open: boolean;
  adapters: readonly string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onClose={onClose} title={t('platform.ai.providers.add')}>
      <ProviderForm adapters={adapters} onDone={onClose} />
    </Dialog>
  );
}

// ───────────────────────────── models ─────────────────────────────

const PRICE_FIELDS = ['inputMicrosPerM', 'cachedInputMicrosPerM', 'outputMicrosPerM'] as const;
type PriceField = (typeof PRICE_FIELDS)[number];

function ModelForm({
  provider,
  model,
  onDone,
}: {
  provider: AiProviderDto;
  /** null = create. */
  model: AiModelDto | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({
    modelId: model?.modelId ?? '',
    displayName: model?.displayName ?? '',
    isEnabled: model?.isEnabled ?? true,
    prices: {
      inputMicrosPerM: model ? usdInputText(model.prices.inputMicrosPerM) : '',
      cachedInputMicrosPerM: model ? usdInputText(model.prices.cachedInputMicrosPerM) : '',
      outputMicrosPerM: model ? usdInputText(model.prices.outputMicrosPerM) : '',
    } as Record<PriceField, string>,
    maxOutputTokens: String(model?.maxOutputTokens ?? 1200),
    reasoningEffort: (model?.reasoningEffort ?? '') as AiReasoningEffort | '',
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const out: Record<string, string> = {};
    if (!model && !aiWireModelIdSchema.safeParse(f.modelId).success)
      out.modelId = t('platform.ai.errors.invalid_model_id');
    if (!nameSchema.safeParse(f.displayName).success)
      out.displayName = t('platform.validation.required');
    const prices = {} as Record<PriceField, number>;
    for (const k of PRICE_FIELDS) {
      const m = parseUsdToMicros(f.prices[k]);
      if (m === null || !aiPriceMicrosSchema.safeParse(m).success)
        out[k] = t('platform.ai.errors.invalid_price');
      else prices[k] = m;
    }
    const maxTokens = Number(f.maxOutputTokens);
    if (!Number.isInteger(maxTokens) || maxTokens < 64 || maxTokens > 32_000)
      out.maxOutputTokens = t('platform.ai.errors.invalid_max_tokens');
    setErrs(out);
    if (Object.keys(out).length) return;
    const reasoningEffort = f.reasoningEffort === '' ? null : f.reasoningEffort;
    setBusy(true);
    setError(null);
    try {
      const saved = model
        ? await platformAiApi.updateModel(model.id, {
            version: model.version,
            displayName: f.displayName.trim(),
            isEnabled: f.isEnabled,
            prices,
            maxOutputTokens: maxTokens,
            reasoningEffort,
          })
        : await platformAiApi.createModel(provider.id, {
            modelId: f.modelId.trim(),
            displayName: f.displayName.trim(),
            isEnabled: f.isEnabled,
            prices,
            maxOutputTokens: maxTokens,
            reasoningEffort,
          });
      applyModel(qc, saved);
      void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const priceInput = (k: PriceField, label: string) => (
    <Input
      key={k}
      id={`ai-m-${k}`}
      label={label}
      dir="ltr"
      inputMode="decimal"
      suffix="USD"
      value={f.prices[k]}
      error={errs[k]}
      onChange={(e) => setF((p) => ({ ...p, prices: { ...p.prices, [k]: e.target.value } }))}
    />
  );
  return (
    <form id="ai-model-form" noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <Input
        id="ai-m-modelId"
        label={t('platform.ai.models.modelId')}
        hint={t('platform.ai.models.modelIdHint')}
        dir="ltr"
        value={f.modelId}
        disabled={model !== null}
        error={errs.modelId}
        onChange={(e) => setF((p) => ({ ...p, modelId: e.target.value }))}
      />
      <Input
        id="ai-m-displayName"
        label={t('platform.ai.models.displayName')}
        value={f.displayName}
        error={errs.displayName}
        onChange={(e) => setF((p) => ({ ...p, displayName: e.target.value }))}
      />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-base font-medium text-ink">
          {t('platform.ai.models.prices')}
        </legend>
        <p className="text-sm text-ink-soft">{t('platform.ai.models.pricesHint')}</p>
        {priceInput('inputMicrosPerM', t('platform.ai.models.priceInput'))}
        {priceInput('cachedInputMicrosPerM', t('platform.ai.models.priceCached'))}
        {priceInput('outputMicrosPerM', t('platform.ai.models.priceOutput'))}
      </fieldset>
      {model && <Alert tone="info">{t('platform.ai.models.newPricesNote')}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          id="ai-m-max"
          label={t('platform.ai.models.maxOutput')}
          dir="ltr"
          inputMode="numeric"
          value={f.maxOutputTokens}
          error={errs.maxOutputTokens}
          onChange={(e) => setF((p) => ({ ...p, maxOutputTokens: e.target.value }))}
        />
        <Select
          id="ai-m-reasoning"
          label={t('platform.ai.models.reasoning')}
          value={f.reasoningEffort}
          onChange={(e) =>
            setF((p) => ({ ...p, reasoningEffort: e.target.value as AiReasoningEffort | '' }))
          }
        >
          <option value="">{t('platform.ai.models.reasoningNone')}</option>
          {AI_REASONING_EFFORTS.map((r) => (
            <option key={r} value={r}>
              {t(`platform.ai.models.effort.${r}`)}
            </option>
          ))}
        </Select>
      </div>
      <Switch
        id="ai-m-enabled"
        label={t('platform.ai.models.enabled')}
        checked={f.isEnabled}
        onChange={(v) => setF((p) => ({ ...p, isEnabled: v }))}
      />
      {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
      <div className="flex justify-end">
        <Button type="submit" busy={busy}>
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </form>
  );
}

export function ModelDialog({
  provider,
  model,
  open,
  onClose,
}: {
  provider: AiProviderDto;
  model: AiModelDto | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="sheet"
      title={model ? t('platform.ai.models.edit') : t('platform.ai.models.add')}
    >
      <ModelForm key={model?.id ?? 'new'} provider={provider} model={model} onDone={onClose} />
    </Dialog>
  );
}

/** A 409 has_dependants of a provider/model delete → a sentence listing what still uses it. */
export function dependantsMessage(t: TFunction, err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== 'CONFLICT') return null;
  const d = err.details as { reason?: string; dependants?: Record<string, unknown> } | undefined;
  if (d?.reason !== 'has_dependants') return null;
  const list = Object.entries(d.dependants ?? {})
    .filter(([, n]) => n === true || (typeof n === 'number' && n > 0))
    .map(([k, n]) =>
      t(`platform.ai.dependants.${k}`, { n: typeof n === 'number' ? n : 1, defaultValue: k }),
    )
    .join(t('common.listSeparator'));
  return t('platform.ai.errors.has_dependants', { list });
}
