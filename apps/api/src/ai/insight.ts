import { createHash } from 'node:crypto';
import {
  addDaysToBusinessDate,
  AI_DEFAULTS,
  aiInsightModelOutputSchema,
  buildInsightFacts,
  buildSalesSummary,
  insightHighlights,
  periodMonthOf,
  newId,
  type AiErrorKindValue,
  type AiInsightHighlight,
  type AiInsightResponse,
  type InsightFacts,
  type InsightFactsInput,
} from '@diyaf/shared';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { aiInsights } from '../db/schema';
import {
  itemAggregates,
  salesAggregates,
  tenantToday,
  type Scope,
} from '../routes/reports/service';
import { loadEffectiveAiConfig } from './config';
import type { AiHost } from './gateway';
import { loadQuota, recordProviderHealth, recordUsage } from './ledger';
import { AI_PROMPT_VERSION, INSIGHT_INSTRUCTIONS } from './prompt';
import { toStrictJsonSchema } from './tools/json-schema';
import { salesByTimeRows } from './tools/queries';
import type { AskLog } from './runner';

const PENDING_STALE_MS = 60_000;
const INSIGHT_BUDGET_MS = 30_000;

/** The deterministic inputs of the card (§21.4.6 step 3): scope-wide, tenant timezone. */
export async function loadInsightFactsInput(
  db: Db,
  scope: Scope,
  today: string,
  timezone: string,
): Promise<InsightFactsInput> {
  const d = (n: number) => addDaysToBusinessDate(today, n);
  const range = { from: d(-35), to: d(-1) };
  const [dayRows, last7, prev7, yest, hours] = await Promise.all([
    salesAggregates(db, scope, range),
    itemAggregates(db, scope, { from: d(-7), to: d(-1) }),
    itemAggregates(db, scope, { from: d(-14), to: d(-8) }),
    itemAggregates(db, scope, { from: d(-1), to: d(-1) }),
    salesByTimeRows(db, scope, { from: d(-1), to: d(-1) }, 'hour', timezone),
  ]);
  const days = buildSalesSummary(range, dayRows).days.map((x) => ({
    businessDate: x.businessDate,
    netSales: x.netSales,
    invoices: x.invoiceCount,
    refunds: x.refunds,
    refundCount: x.refundCount,
  }));
  const items = new Map<string, InsightFactsInput['items'][number]>();
  const add = (rows: typeof last7, field: 'qtyLast7' | 'qtyPrev7' | 'qtyYesterday') => {
    for (const r of rows) {
      const cur = items.get(r.itemId) ?? {
        itemId: r.itemId,
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        qtyLast7: 0,
        qtyPrev7: 0,
        qtyYesterday: 0,
      };
      cur[field] += r.sold.qty - r.refunded.qty;
      items.set(r.itemId, cur);
    }
  };
  add(last7, 'qtyLast7');
  add(prev7, 'qtyPrev7');
  add(yest, 'qtyYesterday');
  const byHour = new Map(hours.map((h) => [h.key, h]));
  return {
    today,
    days,
    items: [...items.values()].filter(
      (i) => i.qtyLast7 > 0 || i.qtyPrev7 > 0 || i.qtyYesterday > 0,
    ),
    hoursYesterday: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      invoices: byHour.get(hour)?.invoices ?? 0,
      sales: byHour.get(hour)?.sales ?? 0,
    })),
  };
}

type Row = typeof aiInsights.$inferSelect;

function readyResponse(row: Row, scope: Scope): AiInsightResponse {
  return {
    state: 'ready',
    businessDate: row.businessDate,
    subjectDate: addDaysToBusinessDate(row.businessDate, -1),
    branchId: row.branchId,
    branch: scope.branch,
    generatedAt: row.updatedAt.toISOString(),
    ar: { title: row.titleAr ?? '', body: row.bodyAr ?? '' },
    en: { title: row.titleEn ?? '', body: row.bodyEn ?? '' },
    highlights: (row.highlights ?? []) as AiInsightHighlight[],
  };
}

/** GET /ai/insight (§21.4.6): lazy, cached per (tenant, scope, business date). */
export async function getInsight(
  db: Db,
  host: AiHost,
  auth: { tenantId: string; userId: string },
  scope: Scope,
  log: AskLog,
  now: Date = new Date(),
): Promise<AiInsightResponse> {
  const started = Date.now();
  const cfg = await loadEffectiveAiConfig(db, auth.tenantId, host);
  if (!cfg.enabled || !cfg.insightEnabled) return { state: 'disabled' };
  if (!cfg.ready || !cfg.model)
    return { state: 'unavailable', reason: 'not_configured', retryAfterMs: null };
  const model = cfg.model;
  const { today, timezone } = await tenantToday(db, auth.tenantId, now);
  const scopeKey = scope.branchId ?? 'all';

  const [existing] = await db
    .select()
    .from(aiInsights)
    .where(
      and(
        eq(aiInsights.tenantId, auth.tenantId),
        eq(aiInsights.scopeKey, scopeKey),
        eq(aiInsights.businessDate, today),
      ),
    )
    .limit(1);
  if (existing) {
    if (existing.status === 'ready') return readyResponse(existing, scope);
    if (
      existing.status === 'generating' &&
      now.getTime() - existing.updatedAt.getTime() < PENDING_STALE_MS
    )
      return { state: 'pending', retryAfterMs: AI_DEFAULTS.insightPendingPollMs };
    if (
      existing.status === 'failed' &&
      existing.retryAfter &&
      existing.retryAfter.getTime() > now.getTime()
    )
      return {
        state: 'unavailable',
        reason: 'provider_error',
        retryAfterMs: Math.max(1, existing.retryAfter.getTime() - now.getTime()),
      };
  }

  const factsInput = await loadInsightFactsInput(db, scope, today, timezone);
  const facts: InsightFacts | null = buildInsightFacts(factsInput);
  if (!facts) return { state: 'no_data' };

  const { quota } = await loadQuota(
    db,
    auth.tenantId,
    timezone,
    cfg.capMicros,
    cfg.warnThresholdBp,
    now,
  );
  if (quota.state === 'reached')
    return { state: 'unavailable', reason: 'quota', retryAfterMs: null };

  const highlights = insightHighlights(facts);
  const claimed = await db
    .insert(aiInsights)
    .values({
      id: newId(),
      tenantId: auth.tenantId,
      branchId: scope.branchId,
      scopeKey,
      businessDate: today,
      status: 'generating',
      facts,
      highlights,
      modelRefId: model.id,
      promptVersion: AI_PROMPT_VERSION,
    })
    .onConflictDoUpdate({
      target: [aiInsights.tenantId, aiInsights.scopeKey, aiInsights.businessDate],
      set: {
        status: 'generating',
        attempts: sql`${aiInsights.attempts} + 1`,
        facts,
        highlights,
        modelRefId: model.id,
        promptVersion: AI_PROMPT_VERSION,
        errorKind: null,
        retryAfter: null,
        updatedAt: now,
        version: sql`${aiInsights.version} + 1`,
      },
      setWhere: sql`(${aiInsights.status} = 'failed' AND ${aiInsights.retryAfter} <= ${now.toISOString()}::timestamptz) OR (${aiInsights.status} = 'generating' AND ${aiInsights.updatedAt} < ${new Date(now.getTime() - PENDING_STALE_MS).toISOString()}::timestamptz)`,
    })
    .returning({ id: aiInsights.id });
  const claim = claimed[0];
  if (!claim) return { state: 'pending', retryAfterMs: AI_DEFAULTS.insightPendingPollMs };

  // ── one gateway call: no tools, strict JSON, 30 s ─────────────────────────────
  const insightId = claim.id;
  const budget = AbortSignal.timeout(INSIGHT_BUDGET_MS);
  let text = '';
  let usage: Parameters<typeof recordUsage>[1]['usage'] = null;
  let errorKind: AiErrorKindValue | null = null;
  let latencyMs = 0;
  let providerRequestId: string | null = null;
  for await (const ev of host.gateway.stream(
    {
      protocol: 1,
      requestId: `insight:${insightId}`,
      providerId: model.providerId,
      model: model.modelId,
      instructions: INSIGHT_INSTRUCTIONS,
      context: JSON.stringify(facts),
      messages: [{ role: 'user', content: 'Write the insight card from the facts.' }],
      tools: [],
      toolChoice: 'none',
      maxOutputTokens: model.maxOutputTokens,
      reasoningEffort: model.reasoningEffort,
      responseFormat: {
        type: 'json_schema',
        name: 'daily_insight',
        schema: toStrictJsonSchema(aiInsightModelOutputSchema),
      },
      safetyIdentifier: createHash('sha256').update(auth.tenantId).digest('hex').slice(0, 32),
    },
    { signal: budget },
  )) {
    if (ev.type === 'text_delta') text += ev.text;
    else if (ev.type === 'completed') {
      usage = ev.usage;
      latencyMs = ev.latencyMs;
      providerRequestId = ev.providerRequestId;
      if (ev.finishReason === 'content_filter') errorKind = 'content_filtered';
    } else if (ev.type === 'failed') {
      usage = ev.usage;
      latencyMs = ev.latencyMs;
      providerRequestId = ev.error.providerRequestId;
      errorKind = ev.error.kind === 'cancelled' && budget.aborted ? 'timeout' : ev.error.kind;
    }
  }

  let output: ReturnType<typeof aiInsightModelOutputSchema.safeParse> | null = null;
  if (errorKind === null) {
    try {
      output = aiInsightModelOutputSchema.safeParse(JSON.parse(text.trim()));
    } catch {
      output = null;
    }
  }
  const valid = output?.success ? output.data : null;
  const rowKind: AiErrorKindValue | null = errorKind;
  if (errorKind !== 'not_configured')
    await recordUsage(db, {
      tenantId: auth.tenantId,
      branchId: scope.branchId,
      userId: auth.userId,
      kind: 'insight',
      requestId: insightId,
      step: 1,
      model,
      usage,
      outcome: rowKind === null ? 'ok' : rowKind === 'cancelled' ? 'cancelled' : 'error',
      errorKind: rowKind,
      latencyMs,
      providerRequestId,
      periodMonth: periodMonthOf(now, timezone),
    });
  if (errorKind === null) await recordProviderHealth(db, model.providerId, null);
  else if (errorKind !== 'cancelled' && errorKind !== 'not_configured')
    await recordProviderHealth(db, model.providerId, errorKind);

  let result: AiInsightResponse;
  if (valid) {
    const [row] = await db
      .update(aiInsights)
      .set({
        status: 'ready',
        titleAr: valid.ar.title,
        bodyAr: valid.ar.body,
        titleEn: valid.en.title,
        bodyEn: valid.en.body,
        errorKind: null,
        retryAfter: null,
        updatedAt: new Date(),
        version: sql`${aiInsights.version} + 1`,
      })
      .where(eq(aiInsights.id, insightId))
      .returning();
    if (!row) throw new Error('insight row vanished');
    result = readyResponse(row, scope);
  } else {
    const retryMs = AI_DEFAULTS.insightRetryMinutes * 60_000;
    await db
      .update(aiInsights)
      .set({
        status: 'failed',
        errorKind: errorKind ?? 'invalid_output',
        retryAfter: new Date(now.getTime() + retryMs),
        updatedAt: new Date(),
        version: sql`${aiInsights.version} + 1`,
      })
      .where(eq(aiInsights.id, insightId));
    result = { state: 'unavailable', reason: 'provider_error', retryAfterMs: retryMs };
  }
  // lazy prune: cache rows older than 35 days are not business data
  await db
    .delete(aiInsights)
    .where(
      and(
        eq(aiInsights.tenantId, auth.tenantId),
        lt(aiInsights.businessDate, addDaysToBusinessDate(today, -35)),
      ),
    );
  log.info(
    {
      tenantId: auth.tenantId,
      scope: scopeKey,
      outcome: valid ? 'ready' : 'failed',
      errorKind,
      latencyMs: Date.now() - started,
    },
    'ai.insight',
  );
  return result;
}
