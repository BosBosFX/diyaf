import {
  aiQuota,
  computeAiCostMicros,
  newId,
  nextMonthStart,
  periodMonthOf,
  type AiErrorKindValue,
  type AiQuota,
  type AiTokenUsage,
  type AiUsageKind,
  type AiUsageOutcome,
} from '@diyaf/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { aiProviders, aiUsage } from '../db/schema';
import type { EffectiveModel } from './config';

export interface UsageInput {
  tenantId: string;
  branchId: string | null;
  userId: string;
  kind: AiUsageKind;
  requestId: string;
  step: number;
  model: EffectiveModel;
  usage: AiTokenUsage | null;
  outcome: AiUsageOutcome;
  errorKind: AiErrorKindValue | null;
  latencyMs: number;
  providerRequestId: string | null;
  /** 'YYYY-MM' of the call's START in the tenant timezone. */
  periodMonth: string;
}

/**
 * Appends ONE ledger row (§21.6, #184): tokens, a price SNAPSHOT of the model, and the cost
 * computed once with computeAiCostMicros. Append-only: nothing ever updates or recomputes a row.
 * Returns the cost in µUSD.
 */
export async function recordUsage(db: DbOrTx, i: UsageInput): Promise<number> {
  const u: AiTokenUsage = i.usage ?? {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  };
  const cached = Math.min(u.cachedInputTokens, u.inputTokens);
  const reasoning = Math.min(u.reasoningTokens, u.outputTokens);
  const cost = computeAiCostMicros(
    { ...u, cachedInputTokens: cached, reasoningTokens: reasoning },
    i.model.prices,
  );
  await db.insert(aiUsage).values({
    id: newId(),
    tenantId: i.tenantId,
    branchId: i.branchId,
    userId: i.userId,
    kind: i.kind,
    requestId: i.requestId,
    step: i.step,
    providerId: i.model.providerId,
    modelRefId: i.model.id,
    modelName: i.model.modelId,
    inputTokens: u.inputTokens,
    cachedInputTokens: cached,
    outputTokens: u.outputTokens,
    reasoningTokens: reasoning,
    inputPriceMicrosPerM: i.model.prices.inputMicrosPerM,
    cachedInputPriceMicrosPerM: i.model.prices.cachedInputMicrosPerM,
    outputPriceMicrosPerM: i.model.prices.outputMicrosPerM,
    costMicros: cost,
    periodMonth: i.periodMonth,
    outcome: i.outcome,
    errorKind: i.outcome === 'ok' ? null : (i.errorKind ?? 'unknown'),
    latencyMs: Math.max(0, Math.round(i.latencyMs)),
    providerRequestId: i.providerRequestId?.slice(0, 200) ?? null,
  });
  return cost;
}

/** Σ cost of the tenant's calls in a tenant-timezone month. */
export async function monthSpend(
  db: DbOrTx,
  tenantId: string,
  periodMonth: string,
): Promise<number> {
  const [r] = await db
    .select({ spent: sql<number>`coalesce(sum(${aiUsage.costMicros}), 0)::bigint`.mapWith(Number) })
    .from(aiUsage)
    .where(and(eq(aiUsage.tenantId, tenantId), eq(aiUsage.periodMonth, periodMonth)));
  return r?.spent ?? 0;
}

/** The owner-facing quota (never USD): state, % used and the renewal date. */
export async function loadQuota(
  db: DbOrTx,
  tenantId: string,
  timezone: string,
  capMicros: number,
  warnThresholdBp: number,
  now: Date = new Date(),
): Promise<{ quota: AiQuota; spent: number; periodMonth: string }> {
  const periodMonth = periodMonthOf(now, timezone);
  const spent = await monthSpend(db, tenantId, periodMonth);
  return {
    quota: { ...aiQuota(spent, capMicros, warnThresholdBp), resetsOn: nextMonthStart(periodMonth) },
    spent,
    periodMonth,
  };
}

/** Best-effort provider health (console): success clears nothing, error records the kind (§21.1.4). */
export async function recordProviderHealth(
  db: DbOrTx,
  providerId: string,
  errorKind: AiErrorKindValue | null,
): Promise<void> {
  try {
    await db
      .update(aiProviders)
      .set(
        errorKind === null
          ? { lastSuccessAt: new Date() }
          : { lastErrorAt: new Date(), lastErrorKind: errorKind },
      )
      .where(eq(aiProviders.id, providerId));
  } catch {
    // health is informational; never fails a request
  }
}
