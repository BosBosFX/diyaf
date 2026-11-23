import { z } from 'zod';
import { AI_ADAPTERS, AI_ERROR_KINDS, AI_REASONING_EFFORTS } from '../constants';
import { AI_QUOTA_STATES } from './ai';
import { isoDateTimeSchema, nameSchema, uuidSchema, versionSchema } from './common';

/*
 * M16 platform console: AI providers, keys, models + prices, defaults, per-tenant AI config and
 * usage/cost (ARCHITECTURE §21.5, decisions #176, #183, #184, #189). Contract (architect).
 *
 * All under /api/v1/platform (platform JWT, PLATFORM_HOST rule, #155/#163). Every route writes
 * exactly one platform_audit_log row (#157/#166/#167): writes inside their transaction with
 * before/after DTO fields, reads in onSend for 2xx. before/after NEVER contain an API key,
 * ciphertext, IV or tag: a key change is audited as { keySet, last4, fingerprint } only.
 *
 * USD money = integer micro-dollars (µUSD; 1 USD = USD_MICROS_PER_USD = 1,000,000), #183.
 * Prices = µUSD per 1,000,000 tokens. The console converts typed decimals with
 * parseUsdToMicros() and shows them with formatUsdMicros() (packages/shared ai).
 */

/** A token price: ≤ $10,000 per 1M tokens. */
export const aiPriceMicrosSchema = z.number().int().min(0).max(10_000_000_000);
/** A monthly cap: ≤ $100,000. 0 = every call refused. */
export const aiCapMicrosSchema = z.number().int().min(0).max(100_000_000_000);
const usdMicrosTotal = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().nonnegative();

export const aiAdapterSchema = z.enum(AI_ADAPTERS);
export const aiErrorKindSchema = z.enum(AI_ERROR_KINDS);
export const aiReasoningEffortSchema = z.enum(AI_REASONING_EFFORTS);

export const aiPricesSchema = z.object({
  inputMicrosPerM: aiPriceMicrosSchema,
  cachedInputMicrosPerM: aiPriceMicrosSchema,
  outputMicrosPerM: aiPriceMicrosSchema,
});
export type AiPricesDto = z.infer<typeof aiPricesSchema>;

// ───────────────────────────── DTOs ─────────────────────────────

/** Write-only key: only whether it is set, its last 4 characters and a short fingerprint. */
export const aiProviderKeyStatusSchema = z.object({
  set: z.boolean(),
  last4: z.string().nullable(),
  /** First 12 hex chars of sha256(key). */
  fingerprint: z.string().nullable(),
  setAt: isoDateTimeSchema.nullable(),
  /**
   * The master key that encrypted it (key_master_id) is loaded from AI_MASTER_KEYS. false while
   * `set` = the key cannot be decrypted (restore that master key or enter the API key again).
   */
  masterKeyAvailable: z.boolean(),
});
export type AiProviderKeyStatus = z.infer<typeof aiProviderKeyStatusSchema>;

export const aiModelDtoSchema = z.object({
  id: uuidSchema,
  providerId: uuidSchema,
  /** Provider wire id, e.g. 'gpt-6.2-sol'. Immutable. */
  modelId: z.string(),
  displayName: z.string(),
  isEnabled: z.boolean(),
  prices: aiPricesSchema,
  maxOutputTokens: z.number().int(),
  reasoningEffort: aiReasoningEffortSchema.nullable(),
  /** It is the platform default model. */
  isDefault: z.boolean(),
  /** Tenants whose override points at it. */
  tenantOverrides: count,
  version: z.number().int(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type AiModelDto = z.infer<typeof aiModelDtoSchema>;

export const aiProviderDtoSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  name: z.string(),
  adapter: aiAdapterSchema,
  baseUrl: z.string().nullable(),
  isEnabled: z.boolean(),
  /** false for the fake adapter (no key needed). */
  needsKey: z.boolean(),
  key: aiProviderKeyStatusSchema,
  health: z.object({
    lastSuccessAt: isoDateTimeSchema.nullable(),
    lastErrorAt: isoDateTimeSchema.nullable(),
    lastErrorKind: aiErrorKindSchema.nullable(),
  }),
  /** Live models, by displayName. */
  models: z.array(aiModelDtoSchema),
  version: z.number().int(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type AiProviderDto = z.infer<typeof aiProviderDtoSchema>;

export const aiPlatformSettingsDtoSchema = z.object({
  defaultModelId: uuidSchema.nullable(),
  defaultMonthlyCapMicros: aiCapMicrosSchema,
  defaultInsightEnabled: z.boolean(),
  /** AI for tenants that have no per-tenant config row. */
  newTenantsEnabled: z.boolean(),
  warnThresholdBp: z.number().int().min(1).max(10_000),
  version: z.number().int(),
  updatedAt: isoDateTimeSchema,
});
export type AiPlatformSettingsDto = z.infer<typeof aiPlatformSettingsDtoSchema>;

/** GET /platform/ai/config → 200 (audit `ai.config_view`). Live providers by name. */
export const platformAiConfigSchema = z.object({
  settings: aiPlatformSettingsDtoSchema,
  providers: z.array(aiProviderDtoSchema),
  /** Adapters registered in the gateway (what "new provider" may pick). */
  adapters: z.array(aiAdapterSchema),
  /** AI_MASTER_KEYS + AI_MASTER_KEY_ACTIVE valid: keys can be stored. */
  masterKey: z.object({ configured: z.boolean(), activeKeyId: z.string().nullable() }),
  /** env AI_ENABLED (operator kill switch). */
  operatorEnabled: z.boolean(),
});
export type PlatformAiConfig = z.infer<typeof platformAiConfigSchema>;

// ───────────────────────────── settings ─────────────────────────────

/**
 * PATCH /platform/ai/settings → 200 AiPlatformSettingsDto (audit `ai.settings_update`,
 * targetType 'ai_settings', targetId null). Omit = keep. defaultModelId must be a live model of
 * a live provider (404 otherwise); a disabled one is allowed (effective config then "not ready").
 * 409 VERSION_CONFLICT { currentVersion }.
 */
export const updateAiSettingsBodySchema = z.object({
  version: versionSchema,
  defaultModelId: uuidSchema.nullable().optional(),
  defaultMonthlyCapMicros: aiCapMicrosSchema.optional(),
  defaultInsightEnabled: z.boolean().optional(),
  newTenantsEnabled: z.boolean().optional(),
  warnThresholdBp: z.number().int().min(1).max(10_000).optional(),
});
export type UpdateAiSettingsBody = z.infer<typeof updateAiSettingsBodySchema>;

// ───────────────────────────── providers ─────────────────────────────

export const aiProviderSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'invalid_slug');

/** https only, no credentials in the URL, ≤ 300 chars. null = the adapter's default endpoint. */
export const aiBaseUrlSchema = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((u) => u.startsWith('https://') && !/^https:\/\/[^/]*@/.test(u), 'invalid_base_url');

/**
 * POST /platform/ai/providers → 201 AiProviderDto (audit `ai.provider_create`, 'ai_provider').
 * 409 CONFLICT { reason: 'duplicate', field: 'slug' } | { reason: 'id_exists' }.
 */
export const createAiProviderBodySchema = z.object({
  id: uuidSchema.optional(),
  slug: aiProviderSlugSchema,
  name: nameSchema,
  adapter: aiAdapterSchema,
  baseUrl: aiBaseUrlSchema.nullable().optional(),
  isEnabled: z.boolean().optional(),
});
export type CreateAiProviderBody = z.infer<typeof createAiProviderBodySchema>;

/** PATCH /platform/ai/providers/:id → 200 (audit `ai.provider_update`). slug and adapter are immutable. */
export const updateAiProviderBodySchema = z.object({
  version: versionSchema,
  name: nameSchema.optional(),
  baseUrl: aiBaseUrlSchema.nullable().optional(),
  isEnabled: z.boolean().optional(),
});
export type UpdateAiProviderBody = z.infer<typeof updateAiProviderBodySchema>;

/*
 * DELETE /platform/ai/providers/:id → 204 (audit `ai.provider_delete`). Soft-deletes the provider
 * and its live models and crypto-shreds its key (all key_* columns null) in one transaction.
 * 409 CONFLICT { reason: 'has_dependants', dependants: { tenants?, defaultModel? } } while one of
 * its live models is the default or a tenant override. ai_usage rows keep their FKs (soft delete).
 */

/**
 * PUT /platform/ai/providers/:id/key → 200 AiProviderDto (audit `ai.provider_key_set`, after
 * { keySet: true, last4, fingerprint }). Encrypts with the ACTIVE master key (§21.2). The key
 * is never logged, echoed, returned or written to the audit. Errors: 503 AI_NOT_CONFIGURED
 * { reason: 'master_key_missing' }; 400 VALIDATION_FAILED [{ path: ['apiKey'], message:
 * 'key_not_supported' }] for an adapter with needsKey false; 404.
 * DELETE /platform/ai/providers/:id/key → 200 AiProviderDto (audit `ai.provider_key_clear`).
 */
export const setAiProviderKeyBodySchema = z.object({
  apiKey: z
    .string()
    .trim()
    .min(8)
    .max(512)
    .regex(/^[\x21-\x7E]+$/, 'invalid_key'),
});
export type SetAiProviderKeyBody = z.infer<typeof setAiProviderKeyBodySchema>;

/**
 * POST /platform/ai/providers/:id/verify → 200 AiVerifyResult (audit `ai.provider_verify`, after
 * the result). Calls gateway.verify (no tokens billed, nothing written to ai_usage); updates the
 * provider's health columns. modelId = one of ITS models (else 404); null = key check only.
 */
export const verifyAiProviderBodySchema = z.object({ modelId: uuidSchema.nullable() });
export type VerifyAiProviderBody = z.infer<typeof verifyAiProviderBodySchema>;
export const aiVerifyResultSchema = z.object({
  ok: z.boolean(),
  errorKind: aiErrorKindSchema.nullable(),
  latencyMs: count,
  checkedAt: isoDateTimeSchema,
});
export type AiVerifyResult = z.infer<typeof aiVerifyResultSchema>;

// ───────────────────────────── models ─────────────────────────────

/** Provider wire model id: 1..100 of [A-Za-z0-9._:/-]. */
export const aiWireModelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._:/-]+$/, 'invalid_model_id');

/**
 * POST /platform/ai/providers/:id/models → 201 AiModelDto (audit `ai.model_create`, 'ai_model').
 * 409 { reason: 'duplicate', field: 'modelId' } among the provider's live models; 404 provider.
 */
export const createAiModelBodySchema = z.object({
  id: uuidSchema.optional(),
  modelId: aiWireModelIdSchema,
  displayName: nameSchema,
  isEnabled: z.boolean().optional(),
  prices: aiPricesSchema,
  maxOutputTokens: z.number().int().min(64).max(32_000).optional(),
  reasoningEffort: aiReasoningEffortSchema.nullable().optional(),
});
export type CreateAiModelBody = z.infer<typeof createAiModelBodySchema>;

/**
 * PATCH /platform/ai/models/:id → 200 AiModelDto (audit `ai.model_update`, before/after of the
 * changed fields incl. prices). New prices apply to calls that START after the commit; recorded
 * usage keeps its snapshot (#184). 409 VERSION_CONFLICT.
 * DELETE /platform/ai/models/:id → 204 (audit `ai.model_delete`); 409 has_dependants
 * { tenants?, defaultModel? } while it is the default or a tenant override.
 */
export const updateAiModelBodySchema = z.object({
  version: versionSchema,
  displayName: nameSchema.optional(),
  isEnabled: z.boolean().optional(),
  prices: aiPricesSchema.optional(),
  maxOutputTokens: z.number().int().min(64).max(32_000).optional(),
  reasoningEffort: aiReasoningEffortSchema.nullable().optional(),
});
export type UpdateAiModelBody = z.infer<typeof updateAiModelBodySchema>;

// ───────────────────────────── per-tenant AI config ─────────────────────────────

/** 'YYYY-MM' (a usage month in the tenant's timezone). */
export const usageMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'invalid_month');

const usageCounters = {
  /** Distinct request ids (asks + insights). */
  requests: count,
  /** Provider calls (ai_usage rows). */
  calls: count,
  /** Calls with outcome ≠ ok. */
  errors: count,
  inputTokens: count,
  cachedInputTokens: count,
  outputTokens: count,
  reasoningTokens: count,
  costMicros: usdMicrosTotal,
};
export const aiUsageCountersSchema = z.object(usageCounters);
export type AiUsageCounters = z.infer<typeof aiUsageCountersSchema>;

export const AI_EFFECTIVE_NOT_READY_REASONS = [
  'no_model',
  'model_disabled',
  'provider_disabled',
  'no_key',
  'operator_disabled',
] as const;

/**
 * GET /platform/tenants/:id/ai → 200 (audit `tenant.ai_view`); also the response of the PUT.
 * config = the stored row (null = none: platform defaults apply with enabled = newTenantsEnabled).
 * effective = what the tenant gets now. month = current month (tenant timezone) usage.
 */
export const platformTenantAiSchema = z.object({
  tenantId: uuidSchema,
  config: z
    .object({
      enabled: z.boolean(),
      modelId: uuidSchema.nullable(),
      monthlyCapMicros: aiCapMicrosSchema.nullable(),
      insightEnabled: z.boolean(),
      version: z.number().int(),
      updatedAt: isoDateTimeSchema,
    })
    .nullable(),
  effective: z.object({
    enabled: z.boolean(),
    insightEnabled: z.boolean(),
    monthlyCapMicros: aiCapMicrosSchema,
    model: z
      .object({
        id: uuidSchema,
        modelId: z.string(),
        displayName: z.string(),
        providerId: uuidSchema,
        providerName: z.string(),
      })
      .nullable(),
    /** Every check of §21.4 "effective config" passes. */
    ready: z.boolean(),
    notReadyReason: z.enum(AI_EFFECTIVE_NOT_READY_REASONS).nullable(),
  }),
  month: aiUsageCountersSchema.extend({
    month: usageMonthSchema,
    usedBp: z.number().int().min(0).max(10_000),
    state: z.enum(AI_QUOTA_STATES),
  }),
});
export type PlatformTenantAi = z.infer<typeof platformTenantAiSchema>;

/**
 * PUT /platform/tenants/:id/ai → 200 PlatformTenantAi (audit `tenant.ai_update`, targetType
 * 'tenant', before/after of the config). Upsert: version null = create (409 VERSION_CONFLICT
 * { currentVersion } if a row exists), else optimistic update. modelId: a live model (404
 * otherwise; disabled allowed). Deleted tenant → 404. Allowed while the tenant is suspended.
 */
export const putTenantAiBodySchema = z.object({
  version: versionSchema.nullable(),
  enabled: z.boolean(),
  modelId: uuidSchema.nullable(),
  monthlyCapMicros: aiCapMicrosSchema.nullable(),
  insightEnabled: z.boolean(),
});
export type PutTenantAiBody = z.infer<typeof putTenantAiBodySchema>;

// ───────────────────────────── usage + cost ─────────────────────────────

export const AI_USAGE_GROUP_BY = ['tenant', 'model', 'month'] as const;
export type AiUsageGroupBy = (typeof AI_USAGE_GROUP_BY)[number];

/**
 * GET /platform/ai/usage?from=YYYY-MM&to=YYYY-MM&groupBy=&tenantId=&modelId= → 200
 * PlatformAiUsage (audit `ai.usage_view`, after: the query). Inclusive months, from ≤ to
 * ('from_after_to' at ['to']), at most 24 months ('range_too_long'). Sums of the stored rows
 * (costMicros = Σ ai_usage.cost_micros, never recomputed). Rows sorted by costMicros DESC
 * (tenant, model) or month ASC (month); zero rows omitted.
 */
export const platformAiUsageQuerySchema = z
  .object({
    from: usageMonthSchema,
    to: usageMonthSchema,
    groupBy: z.enum(AI_USAGE_GROUP_BY),
    tenantId: uuidSchema.optional(),
    modelId: uuidSchema.optional(),
  })
  .superRefine((q, ctx) => {
    const n = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
    if (!/^\d{4}-\d{2}$/.test(q.from) || !/^\d{4}-\d{2}$/.test(q.to)) return;
    if (n(q.from) > n(q.to)) ctx.addIssue({ code: 'custom', path: ['to'], message: 'from_after_to' });
    else if (n(q.to) - n(q.from) + 1 > 24)
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'range_too_long' });
  });
export type PlatformAiUsageQuery = z.infer<typeof platformAiUsageQuerySchema>;

/** Exactly one of tenant / model / month is set, per groupBy. */
export const platformAiUsageRowSchema = aiUsageCountersSchema.extend({
  tenant: z
    .object({ id: uuidSchema, slug: z.string(), nameAr: z.string(), nameEn: z.string() })
    .nullable(),
  model: z
    .object({
      id: uuidSchema,
      /** ai_usage.model_name snapshot of the latest row in range. */
      modelName: z.string(),
      displayName: z.string(),
      providerName: z.string(),
    })
    .nullable(),
  month: usageMonthSchema.nullable(),
});
export type PlatformAiUsageRow = z.infer<typeof platformAiUsageRowSchema>;

export const platformAiUsageSchema = z.object({
  from: usageMonthSchema,
  to: usageMonthSchema,
  groupBy: z.enum(AI_USAGE_GROUP_BY),
  rows: z.array(platformAiUsageRowSchema),
  /** Platform totals for the same filter. */
  totals: aiUsageCountersSchema,
});
export type PlatformAiUsage = z.infer<typeof platformAiUsageSchema>;
