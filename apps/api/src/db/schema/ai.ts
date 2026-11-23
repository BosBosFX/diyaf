import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, id, inCheck, tenantId, ts, updatedAt, version } from './_common';
import {
  AI_ADAPTERS,
  AI_ERROR_KINDS,
  AI_INSIGHT_STATUSES,
  AI_REASONING_EFFORTS,
  AI_USAGE_KINDS,
  AI_USAGE_OUTCOMES,
} from './_enums';
import { platformAdmins } from './platform';
import { branches, users } from './tenancy';

/*
 * M16 AI assistant «اسأل ضياف» (ARCHITECTURE §21.6, decisions #174–#193). Contract file (architect);
 * M16.1 (backend-dev) runs `npm run db:generate` (one migration) and adds `ai_providers`,
 * `ai_models` and `ai_platform_settings` to GLOBAL_TABLES in test/data-rules.test.ts.
 *
 * Platform realm (no tenant_id, like §20.1): ai_providers, ai_models, ai_platform_settings. Read and
 * written only by /api/v1/platform/ai/* (and read by the api's AI service to run tenant asks).
 * Tenant-scoped: tenant_ai_config (written only by the platform), ai_usage (append-only ledger),
 * ai_insights (cache). None of them is pulled by devices (no change_seq).
 *
 * USD money is integer MICRO-dollars (µUSD, 1 USD = 1,000,000), bigint mode 'number' (#183).
 * Token prices are µUSD per 1,000,000 tokens. Never floats, never recomputed from current prices.
 */

const usdMicros = () => bigint({ mode: 'number' });

/** One configured provider instance (e.g. "OpenAI"). The adapter kind picks the gateway adapter. */
export const aiProviders = pgTable(
  'ai_providers',
  {
    id: id(),
    /** Lower-case kebab, unique among live rows, immutable (e.g. 'openai', 'fake'). */
    slug: text().notNull(),
    name: text().notNull(),
    /** AI_ADAPTERS; immutable after create. */
    adapter: text().notNull(),
    /** Optional override of the adapter's API base URL (https only; null = the SDK default). */
    baseUrl: text(),
    isEnabled: boolean().notNull().default(true),
    /*
     * Encrypted API key (#176): AES-256-GCM, 12-byte random IV per write, 16-byte tag,
     * AAD = `diyaf:ai-key:v1:<provider id>`, all base64. `key_master_id` names the master key
     * (AI_MASTER_KEYS id) that encrypted it. All seven key_* columns are set together or all
     * null (CHECK). The API never returns ciphertext, IV, tag or plaintext; only last4 + fingerprint.
     */
    keyCiphertext: text(),
    keyIv: text(),
    keyAuthTag: text(),
    keyMasterId: text(),
    /** Last 4 characters of the key as typed (trimmed). */
    keyLast4: text(),
    /** First 12 hex chars of sha256(key): lets the operator compare keys without seeing them. */
    keyFingerprint: text(),
    keySetAt: ts(),
    /** Admin who stored the key (null when cleared, or when only the CLI re-encrypted it). */
    keySetBy: uuid().references(() => platformAdmins.id),
    /** Provider health for the console, updated after each real provider call (best effort). */
    lastSuccessAt: ts(),
    lastErrorAt: ts(),
    lastErrorKind: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
    deletedAt: deletedAt(),
  },
  (t) => [
    inCheck('ai_providers_adapter_check', t.adapter, AI_ADAPTERS),
    check(
      'ai_providers_key_columns_check',
      sql`num_nonnulls(${t.keyCiphertext}, ${t.keyIv}, ${t.keyAuthTag}, ${t.keyMasterId}, ${t.keyLast4}, ${t.keyFingerprint}, ${t.keySetAt}) IN (0, 7)`,
    ),
    check(
      'ai_providers_last_error_kind_check',
      sql`${t.lastErrorKind} IS NULL OR ${t.lastErrorKind} IN (${sql.raw(
        AI_ERROR_KINDS.map((v) => `'${v}'`).join(', '),
      )})`,
    ),
    uniqueIndex('ai_providers_slug_uq')
      .on(t.slug)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

/** A model offered by a provider, with its current price per 1M tokens (µUSD). */
export const aiModels = pgTable(
  'ai_models',
  {
    id: id(),
    providerId: uuid()
      .notNull()
      .references(() => aiProviders.id),
    /** The provider's model id sent on the wire, e.g. 'gpt-6.2-sol'. Immutable after create. */
    modelId: text().notNull(),
    displayName: text().notNull(),
    isEnabled: boolean().notNull().default(true),
    inputPriceMicrosPerM: usdMicros().notNull(),
    cachedInputPriceMicrosPerM: usdMicros().notNull(),
    outputPriceMicrosPerM: usdMicros().notNull(),
    /** max_output_tokens per provider call (reasoning tokens count against it). */
    maxOutputTokens: integer().notNull().default(1200),
    /** AI_REASONING_EFFORTS or null (= provider default / not a reasoning model). */
    reasoningEffort: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
    deletedAt: deletedAt(),
  },
  (t) => [
    check(
      'ai_models_prices_check',
      sql`${t.inputPriceMicrosPerM} >= 0 AND ${t.cachedInputPriceMicrosPerM} >= 0 AND ${t.outputPriceMicrosPerM} >= 0`,
    ),
    check('ai_models_max_output_check', sql`${t.maxOutputTokens} BETWEEN 64 AND 32000`),
    check(
      'ai_models_reasoning_effort_check',
      sql`${t.reasoningEffort} IS NULL OR ${t.reasoningEffort} IN (${sql.raw(
        AI_REASONING_EFFORTS.map((v) => `'${v}'`).join(', '),
      )})`,
    ),
    uniqueIndex('ai_models_provider_model_uq')
      .on(t.providerId, t.modelId)
      .where(sql`${t.deletedAt} IS NULL`),
    index('ai_models_provider_idx').on(t.providerId),
  ],
);

/**
 * Singleton (id = 1) platform defaults. Created lazily by the API (INSERT … ON CONFLICT DO
 * NOTHING with the AI_DEFAULTS values) and by the seed; never deleted.
 */
export const aiPlatformSettings = pgTable(
  'ai_platform_settings',
  {
    id: smallint().primaryKey().default(1),
    /** Default model for tenants without an override; null = AI not configured (unless overridden). */
    defaultModelId: uuid().references(() => aiModels.id),
    defaultMonthlyCapMicros: usdMicros().notNull().default(5_000_000),
    defaultInsightEnabled: boolean().notNull().default(true),
    /** Tenants WITHOUT a tenant_ai_config row: AI enabled? (seed false; the demo tenant gets a row). */
    newTenantsEnabled: boolean().notNull().default(false),
    /** Owner-facing warning threshold, basis points of the cap (1..10000). */
    warnThresholdBp: integer().notNull().default(8000),
    updatedAt: updatedAt(),
    version: version(),
    updatedBy: uuid().references(() => platformAdmins.id),
  },
  (t) => [
    check('ai_platform_settings_singleton_check', sql`${t.id} = 1`),
    check('ai_platform_settings_cap_check', sql`${t.defaultMonthlyCapMicros} >= 0`),
    check('ai_platform_settings_warn_check', sql`${t.warnThresholdBp} BETWEEN 1 AND 10000`),
  ],
);

/**
 * Per-tenant AI configuration, written only by the platform console (PUT /platform/tenants/:id/ai).
 * Tenant-level (no branch_id). One row per tenant; never soft-deleted (no deleted_at): "off" is
 * `enabled = false`. Absent row = platform defaults with enabled = newTenantsEnabled.
 */
export const tenantAiConfig = pgTable(
  'tenant_ai_config',
  {
    id: id(),
    tenantId: tenantId(),
    enabled: boolean().notNull(),
    /** Override of the platform default model (the model implies its provider); null = default. */
    modelId: uuid().references(() => aiModels.id),
    /** Override of the default monthly cap; null = default. 0 = every call refused. */
    monthlyCapMicros: usdMicros(),
    insightEnabled: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
    updatedBy: uuid().references(() => platformAdmins.id),
  },
  (t) => [
    uniqueIndex('tenant_ai_config_tenant_uq').on(t.tenantId),
    check(
      'tenant_ai_config_cap_check',
      sql`${t.monthlyCapMicros} IS NULL OR ${t.monthlyCapMicros} >= 0`,
    ),
  ],
);

/**
 * Usage + cost ledger (#184): ONE row per provider call (gateway step), append-only (no
 * updated_at/version/deleted_at; the API never updates or deletes rows). Prices are a SNAPSHOT of
 * ai_models at call time and cost_micros is computed once at insert (computeAiCostMicros);
 * nothing is ever recomputed from current prices. period_month = 'YYYY-MM' of the call's start in
 * the tenant's timezone (the cap and every monthly figure use it).
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    /** UUIDv7 (newId()). */
    id: id(),
    tenantId: tenantId(),
    /** The ask's effective branch scope; null = all branches (tenant-wide actor). */
    branchId: uuid().references(() => branches.id),
    /** The signed-in user who asked (ask) or opened the dashboard (insight). Never sent to a provider. */
    userId: uuid()
      .notNull()
      .references(() => users.id),
    kind: text().notNull(),
    /** The ask id (client UUIDv7) or the ai_insights row id: groups the steps of one request. */
    requestId: uuid().notNull(),
    /** 1-based provider call number within the request. */
    step: smallint().notNull(),
    providerId: uuid()
      .notNull()
      .references(() => aiProviders.id),
    modelRefId: uuid()
      .notNull()
      .references(() => aiModels.id),
    /** Snapshot of ai_models.model_id (the wire model id). */
    modelName: text().notNull(),
    /** Total input tokens INCLUDING cached ones (provider usage.input_tokens). */
    inputTokens: integer().notNull(),
    cachedInputTokens: integer().notNull(),
    /** Total output tokens INCLUDING reasoning tokens (billed as output). */
    outputTokens: integer().notNull(),
    reasoningTokens: integer().notNull(),
    inputPriceMicrosPerM: usdMicros().notNull(),
    cachedInputPriceMicrosPerM: usdMicros().notNull(),
    outputPriceMicrosPerM: usdMicros().notNull(),
    costMicros: usdMicros().notNull(),
    periodMonth: text().notNull(),
    outcome: text().notNull(),
    errorKind: text(),
    latencyMs: integer().notNull(),
    /** The provider's request id (support tickets); never a key or prompt. */
    providerRequestId: text(),
    createdAt: createdAt(),
  },
  (t) => [
    inCheck('ai_usage_kind_check', t.kind, AI_USAGE_KINDS),
    inCheck('ai_usage_outcome_check', t.outcome, AI_USAGE_OUTCOMES),
    check(
      'ai_usage_error_kind_check',
      sql`(${t.outcome} = 'ok') = (${t.errorKind} IS NULL) AND (${t.errorKind} IS NULL OR ${t.errorKind} IN (${sql.raw(
        AI_ERROR_KINDS.map((v) => `'${v}'`).join(', '),
      )}))`,
    ),
    check(
      'ai_usage_tokens_check',
      sql`${t.inputTokens} >= 0 AND ${t.cachedInputTokens} BETWEEN 0 AND ${t.inputTokens} AND ${t.outputTokens} >= 0 AND ${t.reasoningTokens} BETWEEN 0 AND ${t.outputTokens} AND ${t.step} >= 1 AND ${t.latencyMs} >= 0`,
    ),
    check(
      'ai_usage_money_check',
      sql`${t.costMicros} >= 0 AND ${t.inputPriceMicrosPerM} >= 0 AND ${t.cachedInputPriceMicrosPerM} >= 0 AND ${t.outputPriceMicrosPerM} >= 0`,
    ),
    check('ai_usage_period_month_check', sql`${t.periodMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    index('ai_usage_tenant_month_idx').on(t.tenantId, t.periodMonth),
    index('ai_usage_month_model_idx').on(t.periodMonth, t.modelRefId),
    index('ai_usage_request_idx').on(t.requestId),
  ],
);

/**
 * Daily insight cache (#185): one row per (tenant, scope, business date in the tenant timezone).
 * scope_key = 'all' (branch_id null) or the branch uuid as text (branch_id set). A cache, not a
 * business record: rows older than 35 days may be hard-deleted by the API (lazy prune).
 */
export const aiInsights = pgTable(
  'ai_insights',
  {
    id: id(),
    tenantId: tenantId(),
    branchId: uuid().references(() => branches.id),
    scopeKey: text().notNull(),
    /** Today's business date (the card's day); the facts describe the previous business date. */
    businessDate: date({ mode: 'string' }).notNull(),
    status: text().notNull(),
    titleAr: text(),
    bodyAr: text(),
    titleEn: text(),
    bodyEn: text(),
    /** InsightFacts (packages/shared ai) computed by the API; what the model phrased. */
    facts: jsonb().notNull(),
    /** AiInsightHighlight[] (deterministic numbers shown on the card). */
    highlights: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    modelRefId: uuid().references(() => aiModels.id),
    promptVersion: integer().notNull(),
    attempts: integer().notNull().default(1),
    errorKind: text(),
    /** status 'failed': a GET after this instant retries the generation. */
    retryAfter: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
  },
  (t) => [
    inCheck('ai_insights_status_check', t.status, AI_INSIGHT_STATUSES),
    check(
      'ai_insights_scope_check',
      sql`(${t.scopeKey} = 'all') = (${t.branchId} IS NULL) AND (${t.branchId} IS NULL OR ${t.scopeKey} = ${t.branchId}::text)`,
    ),
    check(
      'ai_insights_ready_check',
      sql`${t.status} <> 'ready' OR num_nonnulls(${t.titleAr}, ${t.bodyAr}, ${t.titleEn}, ${t.bodyEn}) = 4`,
    ),
    uniqueIndex('ai_insights_scope_day_uq').on(t.tenantId, t.scopeKey, t.businessDate),
  ],
);
