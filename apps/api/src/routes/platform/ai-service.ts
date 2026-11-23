import {
  AI_ADAPTERS,
  aiQuota,
  periodMonthOf,
  type AiModelDto,
  type AiPlatformSettingsDto,
  type AiProviderDto,
  type AiUsageCounters,
  type PlatformAiConfig,
  type PlatformAiUsage,
  type PlatformAiUsageQuery,
  type PlatformAiUsageRow,
  type PlatformTenantAi,
} from '@diyaf/shared';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import type { aiPlatformSettings } from '../../db/schema';
import { aiModels, aiProviders, aiUsage, tenantAiConfig, tenants } from '../../db/schema';
import { loadAiSettings, loadEffectiveAiConfig } from '../../ai/config';
import type { AiHost } from '../../ai/gateway';
import { masterKeyAvailable } from '../../ai/key-store';
import { AppError } from '../../plugins/errors';
import { loadLiveTenant } from './tenants-service';

type ProviderRow = typeof aiProviders.$inferSelect;
type ModelRow = typeof aiModels.$inferSelect;
type SettingsRow = typeof aiPlatformSettings.$inferSelect;
type TenantConfigRow = typeof tenantAiConfig.$inferSelect;

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

// ───────────────────────────── DTOs ─────────────────────────────

export function modelDto(
  m: ModelRow,
  defaultModelId: string | null,
  overrides: number,
): AiModelDto {
  return {
    id: m.id,
    providerId: m.providerId,
    modelId: m.modelId,
    displayName: m.displayName,
    isEnabled: m.isEnabled,
    prices: {
      inputMicrosPerM: m.inputPriceMicrosPerM,
      cachedInputMicrosPerM: m.cachedInputPriceMicrosPerM,
      outputMicrosPerM: m.outputPriceMicrosPerM,
    },
    maxOutputTokens: m.maxOutputTokens,
    reasoningEffort: m.reasoningEffort as AiModelDto['reasoningEffort'],
    isDefault: m.id === defaultModelId,
    tenantOverrides: overrides,
    version: m.version,
    createdAt: iso(m.createdAt),
    updatedAt: iso(m.updatedAt),
  };
}

export function providerDto(
  p: ProviderRow,
  host: Pick<AiHost, 'needsKey' | 'masterKeys'>,
  models: AiModelDto[],
): AiProviderDto {
  const set = p.keyCiphertext !== null;
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    adapter: p.adapter as AiProviderDto['adapter'],
    baseUrl: p.baseUrl,
    isEnabled: p.isEnabled,
    needsKey: host.needsKey(p.adapter),
    key: {
      set,
      last4: p.keyLast4,
      fingerprint: p.keyFingerprint,
      setAt: isoOrNull(p.keySetAt),
      masterKeyAvailable: set ? masterKeyAvailable(host.masterKeys, p) : true,
    },
    health: {
      lastSuccessAt: isoOrNull(p.lastSuccessAt),
      lastErrorAt: isoOrNull(p.lastErrorAt),
      lastErrorKind: p.lastErrorKind as AiProviderDto['health']['lastErrorKind'],
    },
    models,
    version: p.version,
    createdAt: iso(p.createdAt),
    updatedAt: iso(p.updatedAt),
  };
}

export function settingsDto(s: SettingsRow): AiPlatformSettingsDto {
  return {
    defaultModelId: s.defaultModelId,
    defaultMonthlyCapMicros: s.defaultMonthlyCapMicros,
    defaultInsightEnabled: s.defaultInsightEnabled,
    newTenantsEnabled: s.newTenantsEnabled,
    warnThresholdBp: s.warnThresholdBp,
    version: s.version,
    updatedAt: iso(s.updatedAt),
  };
}

/** tenant overrides per model id. */
async function overrideCounts(db: DbOrTx): Promise<Map<string, number>> {
  const rows = await db
    .select({ modelId: tenantAiConfig.modelId, n: sql<number>`count(*)`.mapWith(Number) })
    .from(tenantAiConfig)
    .where(sql`${tenantAiConfig.modelId} is not null`)
    .groupBy(tenantAiConfig.modelId);
  return new Map(rows.flatMap((r) => (r.modelId ? [[r.modelId, r.n] as const] : [])));
}

/** Live providers (by name) with their live models (by display name). */
export async function loadProviderDtos(
  db: DbOrTx,
  host: Pick<AiHost, 'needsKey' | 'masterKeys'>,
  onlyId?: string,
): Promise<AiProviderDto[]> {
  const settings = await loadAiSettings(db);
  const providers = await db
    .select()
    .from(aiProviders)
    .where(and(isNull(aiProviders.deletedAt), onlyId ? eq(aiProviders.id, onlyId) : undefined))
    .orderBy(asc(aiProviders.name), asc(aiProviders.id));
  if (providers.length === 0) return [];
  const models = await db
    .select()
    .from(aiModels)
    .where(
      and(
        isNull(aiModels.deletedAt),
        inArray(
          aiModels.providerId,
          providers.map((p) => p.id),
        ),
      ),
    )
    .orderBy(asc(aiModels.displayName), asc(aiModels.id));
  const counts = await overrideCounts(db);
  return providers.map((p) =>
    providerDto(
      p,
      host,
      models
        .filter((m) => m.providerId === p.id)
        .map((m) => modelDto(m, settings.defaultModelId, counts.get(m.id) ?? 0)),
    ),
  );
}

export async function loadProviderDto(
  db: DbOrTx,
  host: Pick<AiHost, 'needsKey' | 'masterKeys'>,
  id: string,
): Promise<AiProviderDto> {
  const [dto] = await loadProviderDtos(db, host, id);
  if (!dto) throw new AppError('NOT_FOUND', 'Provider not found');
  return dto;
}

export async function loadModelDto(db: DbOrTx, id: string): Promise<AiModelDto> {
  const [m] = await db
    .select({ m: aiModels })
    .from(aiModels)
    .innerJoin(aiProviders, eq(aiProviders.id, aiModels.providerId))
    .where(and(eq(aiModels.id, id), isNull(aiModels.deletedAt), isNull(aiProviders.deletedAt)))
    .limit(1);
  if (!m) throw new AppError('NOT_FOUND', 'Model not found');
  const settings = await loadAiSettings(db);
  const counts = await overrideCounts(db);
  return modelDto(m.m, settings.defaultModelId, counts.get(id) ?? 0);
}

export async function loadPlatformAiConfig(
  db: DbOrTx,
  host: Pick<AiHost, 'needsKey' | 'masterKeys' | 'operatorEnabled' | 'adapterKinds'>,
): Promise<PlatformAiConfig> {
  const settings = await loadAiSettings(db);
  return {
    settings: settingsDto(settings),
    providers: await loadProviderDtos(db, host),
    adapters: host
      .adapterKinds()
      .filter((k): k is (typeof AI_ADAPTERS)[number] =>
        (AI_ADAPTERS as readonly string[]).includes(k),
      ),
    masterKey: {
      configured: host.masterKeys.activeId !== null,
      activeKeyId: host.masterKeys.activeId,
    },
    operatorEnabled: host.operatorEnabled,
  };
}

/** A live model of a live provider, else 404. */
export async function assertLiveModel(db: DbOrTx, id: string): Promise<void> {
  const [r] = await db
    .select({ id: aiModels.id })
    .from(aiModels)
    .innerJoin(aiProviders, eq(aiProviders.id, aiModels.providerId))
    .where(and(eq(aiModels.id, id), isNull(aiModels.deletedAt), isNull(aiProviders.deletedAt)))
    .limit(1);
  if (!r) throw new AppError('NOT_FOUND', 'Model not found');
}

/** Tenants whose override points at one of these models (live tenant configs). */
export async function countOverrides(db: DbOrTx, modelIds: string[]): Promise<number> {
  if (modelIds.length === 0) return 0;
  const [r] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(tenantAiConfig)
    .where(inArray(tenantAiConfig.modelId, modelIds));
  return r?.n ?? 0;
}

// ───────────────────────────── usage ─────────────────────────────

const big = (col: Parameters<typeof sql>[1]) =>
  sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);
const COUNTERS = {
  requests: sql<number>`count(distinct ${aiUsage.requestId})`.mapWith(Number),
  calls: sql<number>`count(*)`.mapWith(Number),
  errors: sql<number>`count(*) filter (where ${aiUsage.outcome} <> 'ok')`.mapWith(Number),
  inputTokens: big(aiUsage.inputTokens),
  cachedInputTokens: big(aiUsage.cachedInputTokens),
  outputTokens: big(aiUsage.outputTokens),
  reasoningTokens: big(aiUsage.reasoningTokens),
  costMicros: big(aiUsage.costMicros),
};
const ZERO: AiUsageCounters = {
  requests: 0,
  calls: 0,
  errors: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  costMicros: 0,
};

function usageWhere(q: {
  from: string;
  to: string;
  tenantId?: string;
  modelId?: string;
}): SQL | undefined {
  return and(
    gte(aiUsage.periodMonth, q.from),
    lte(aiUsage.periodMonth, q.to),
    q.tenantId ? eq(aiUsage.tenantId, q.tenantId) : undefined,
    q.modelId ? eq(aiUsage.modelRefId, q.modelId) : undefined,
  );
}

export async function usageTotals(
  db: DbOrTx,
  q: { from: string; to: string; tenantId?: string; modelId?: string },
): Promise<AiUsageCounters> {
  const [r] = await db.select(COUNTERS).from(aiUsage).where(usageWhere(q));
  return r ?? ZERO;
}

export async function usageReport(db: DbOrTx, q: PlatformAiUsageQuery): Promise<PlatformAiUsage> {
  const where = usageWhere(q);
  const totals = await usageTotals(db, q);
  let rows: PlatformAiUsageRow[];
  if (q.groupBy === 'tenant') {
    const r = await db
      .select({
        id: aiUsage.tenantId,
        slug: tenants.slug,
        nameAr: tenants.nameAr,
        nameEn: tenants.nameEn,
        ...COUNTERS,
      })
      .from(aiUsage)
      .innerJoin(tenants, eq(tenants.id, aiUsage.tenantId))
      .where(where)
      .groupBy(aiUsage.tenantId, tenants.slug, tenants.nameAr, tenants.nameEn)
      .orderBy(desc(COUNTERS.costMicros), asc(aiUsage.tenantId));
    rows = r.map(({ id, slug, nameAr, nameEn, ...c }) => ({
      ...c,
      tenant: { id, slug, nameAr, nameEn },
      model: null,
      month: null,
    }));
  } else if (q.groupBy === 'model') {
    const r = await db
      .select({
        id: aiUsage.modelRefId,
        modelName: sql<string>`(array_agg(${aiUsage.modelName} order by ${aiUsage.createdAt} desc))[1]`,
        displayName: aiModels.displayName,
        providerName: aiProviders.name,
        ...COUNTERS,
      })
      .from(aiUsage)
      .innerJoin(aiModels, eq(aiModels.id, aiUsage.modelRefId))
      .innerJoin(aiProviders, eq(aiProviders.id, aiModels.providerId))
      .where(where)
      .groupBy(aiUsage.modelRefId, aiModels.displayName, aiProviders.name)
      .orderBy(desc(COUNTERS.costMicros), asc(aiUsage.modelRefId));
    rows = r.map(({ id, modelName, displayName, providerName, ...c }) => ({
      ...c,
      tenant: null,
      model: { id, modelName, displayName, providerName },
      month: null,
    }));
  } else {
    const r = await db
      .select({ month: aiUsage.periodMonth, ...COUNTERS })
      .from(aiUsage)
      .where(where)
      .groupBy(aiUsage.periodMonth)
      .orderBy(asc(aiUsage.periodMonth));
    rows = r.map(({ month, ...c }) => ({ ...c, tenant: null, model: null, month }));
  }
  return { from: q.from, to: q.to, groupBy: q.groupBy, rows, totals };
}

// ───────────────────────────── per-tenant ─────────────────────────────

export const tenantConfigAudit = (c: TenantConfigRow | null) =>
  c
    ? {
        enabled: c.enabled,
        modelId: c.modelId,
        monthlyCapMicros: c.monthlyCapMicros,
        insightEnabled: c.insightEnabled,
      }
    : null;

export async function loadTenantAi(
  db: DbOrTx,
  host: Pick<AiHost, 'operatorEnabled' | 'masterKeys' | 'needsKey'>,
  tenantId: string,
): Promise<PlatformTenantAi> {
  const t = await loadLiveTenant(db, tenantId);
  const cfg = await loadEffectiveAiConfig(db, tenantId, host);
  const month = periodMonthOf(new Date(), t.timezone);
  const counters = await usageTotals(db, { from: month, to: month, tenantId });
  const q = aiQuota(counters.costMicros, cfg.capMicros, cfg.warnThresholdBp);
  return {
    tenantId,
    config: cfg.tenantRow
      ? {
          enabled: cfg.tenantRow.enabled,
          modelId: cfg.tenantRow.modelId,
          monthlyCapMicros: cfg.tenantRow.monthlyCapMicros,
          insightEnabled: cfg.tenantRow.insightEnabled,
          version: cfg.tenantRow.version,
          updatedAt: iso(cfg.tenantRow.updatedAt),
        }
      : null,
    effective: {
      enabled: cfg.enabled,
      insightEnabled: cfg.insightEnabled,
      monthlyCapMicros: cfg.capMicros,
      model: cfg.model
        ? {
            id: cfg.model.id,
            modelId: cfg.model.modelId,
            displayName: cfg.model.displayName,
            providerId: cfg.model.providerId,
            providerName: cfg.model.providerName,
          }
        : null,
      ready: cfg.ready,
      notReadyReason: cfg.notReadyReason,
    },
    month: { ...counters, month, usedBp: q.usedBp, state: q.state },
  };
}
