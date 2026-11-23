import {
  AI_DEFAULTS,
  type AiNotConfiguredReason,
  type AiPrices,
  type AiReasoningEffort,
} from '@diyaf/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { aiModels, aiPlatformSettings, aiProviders, tenantAiConfig } from '../db/schema';
import type { AiHost } from './gateway';
import { masterKeyAvailable } from './key-store';

type SettingsRow = typeof aiPlatformSettings.$inferSelect;

/** The singleton platform settings (id = 1), created lazily with AI_DEFAULTS (§21.4.2). */
export async function loadAiSettings(db: DbOrTx): Promise<SettingsRow> {
  await db
    .insert(aiPlatformSettings)
    .values({
      id: 1,
      defaultMonthlyCapMicros: AI_DEFAULTS.monthlyCapMicros,
      warnThresholdBp: AI_DEFAULTS.warnThresholdBp,
    })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(aiPlatformSettings)
    .where(eq(aiPlatformSettings.id, 1))
    .limit(1);
  if (!row) throw new Error('ai_platform_settings singleton missing');
  return row;
}

export interface EffectiveModel {
  /** ai_models.id. */
  id: string;
  /** The provider's wire model id. */
  modelId: string;
  displayName: string;
  providerId: string;
  providerName: string;
  adapter: string;
  prices: AiPrices;
  maxOutputTokens: number;
  reasoningEffort: AiReasoningEffort | null;
  isEnabled: boolean;
  modelDeleted: boolean;
  providerEnabled: boolean;
  providerDeleted: boolean;
  keySet: boolean;
  keyMasterId: string | null;
}

export interface EffectiveAiConfig {
  tenantRow: typeof tenantAiConfig.$inferSelect | null;
  settings: SettingsRow;
  enabled: boolean;
  insightEnabled: boolean;
  capMicros: number;
  warnThresholdBp: number;
  model: EffectiveModel | null;
  ready: boolean;
  notReadyReason: Exclude<AiNotConfiguredReason, 'master_key_missing'> | null;
}

export async function loadModel(db: DbOrTx, modelRefId: string): Promise<EffectiveModel | null> {
  const [r] = await db
    .select({ m: aiModels, p: aiProviders })
    .from(aiModels)
    .innerJoin(aiProviders, eq(aiProviders.id, aiModels.providerId))
    .where(eq(aiModels.id, modelRefId))
    .limit(1);
  if (!r) return null;
  return {
    id: r.m.id,
    modelId: r.m.modelId,
    displayName: r.m.displayName,
    providerId: r.p.id,
    providerName: r.p.name,
    adapter: r.p.adapter,
    prices: {
      inputMicrosPerM: r.m.inputPriceMicrosPerM,
      cachedInputMicrosPerM: r.m.cachedInputPriceMicrosPerM,
      outputMicrosPerM: r.m.outputPriceMicrosPerM,
    },
    maxOutputTokens: r.m.maxOutputTokens,
    reasoningEffort: r.m.reasoningEffort as AiReasoningEffort | null,
    isEnabled: r.m.isEnabled,
    modelDeleted: r.m.deletedAt !== null,
    providerEnabled: r.p.isEnabled,
    providerDeleted: r.p.deletedAt !== null,
    keySet: r.p.keyCiphertext !== null,
    keyMasterId: r.p.keyMasterId,
  };
}

/**
 * Effective AI config of a tenant (§21.4.2): the tenant row over the platform settings, then the
 * first failing readiness check. Also used by the platform console.
 */
export async function loadEffectiveAiConfig(
  db: DbOrTx,
  tenantId: string,
  host: Pick<AiHost, 'operatorEnabled' | 'masterKeys' | 'needsKey'>,
): Promise<EffectiveAiConfig> {
  const settings = await loadAiSettings(db);
  const [row] = await db
    .select()
    .from(tenantAiConfig)
    .where(eq(tenantAiConfig.tenantId, tenantId))
    .limit(1);
  const enabled = row?.enabled ?? settings.newTenantsEnabled;
  const modelRefId = row?.modelId ?? settings.defaultModelId;
  const model = modelRefId ? await loadModel(db, modelRefId) : null;

  let reason: EffectiveAiConfig['notReadyReason'] = null;
  if (!host.operatorEnabled) reason = 'operator_disabled';
  else if (!model) reason = 'no_model';
  else if (!model.isEnabled || model.modelDeleted) reason = 'model_disabled';
  else if (!model.providerEnabled || model.providerDeleted) reason = 'provider_disabled';
  else if (
    host.needsKey(model.adapter) &&
    (!model.keySet || !masterKeyAvailable(host.masterKeys, { keyMasterId: model.keyMasterId }))
  )
    reason = 'no_key';

  return {
    tenantRow: row ?? null,
    settings,
    enabled,
    insightEnabled: row ? row.insightEnabled : settings.defaultInsightEnabled,
    capMicros: row?.monthlyCapMicros ?? settings.defaultMonthlyCapMicros,
    warnThresholdBp: settings.warnThresholdBp,
    model,
    ready: reason === null,
    notReadyReason: reason,
  };
}

/** Live (not deleted) check helper for FK targets. */
export async function liveModelExists(db: DbOrTx, id: string): Promise<boolean> {
  const [r] = await db
    .select({ id: aiModels.id })
    .from(aiModels)
    .innerJoin(aiProviders, eq(aiProviders.id, aiModels.providerId))
    .where(and(eq(aiModels.id, id), isNull(aiModels.deletedAt), isNull(aiProviders.deletedAt)))
    .limit(1);
  return !!r;
}
