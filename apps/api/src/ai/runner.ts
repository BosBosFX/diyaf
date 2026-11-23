import { createHash } from 'node:crypto';
import type {
  GatewayEvent,
  GatewayMessage,
  GatewayToolCall,
  GatewayToolDefinition,
  ProviderState,
  TokenUsage,
} from '@diyaf/ai-gateway';
import {
  AI_LIMITS,
  AI_SUGGESTIONS,
  AI_TOOL_NAMES,
  aiToolsFor,
  periodMonthOf,
  type AiAskBody,
  type AiErrorKindValue,
  type AiProviderErrorKind,
  type AiQuota,
  type AiStreamEvent,
  type AiSuggestionKey,
  type AiToolName,
  type AiToolResult,
} from '@diyaf/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { branches } from '../db/schema';
import type { UserAuth } from '../plugins/auth';
import type { Scope } from '../routes/reports/service';
import { buildAiChart } from './charts';
import type { EffectiveAiConfig, EffectiveModel } from './config';
import type { AiHost } from './gateway';
import { loadQuota, recordProviderHealth, recordUsage } from './ledger';
import { ASSISTANT_INSTRUCTIONS, buildAskContext } from './prompt';
import { executeTool, serializeToolResult, toStrictToolJsonSchema } from './tools';

export interface AskLog {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface RunAskInput {
  db: Db;
  host: AiHost;
  log: AskLog;
  auth: UserAuth;
  body: AiAskBody;
  scope: Scope;
  config: EffectiveAiConfig;
  model: EffectiveModel;
  tenant: { today: string; timezone: string };
  /** The HTTP request id, for error events. */
  requestId: string;
  /** Aborted when the client disconnects. */
  signal: AbortSignal;
  emit: (event: AiStreamEvent) => void;
}

/** Gateway kind → what the tenant sees (§21.1.4). null = nothing (client gone). */
export function providerErrorFor(
  kind: AiErrorKindValue,
): { kind: AiProviderErrorKind; retryable: boolean } | null {
  switch (kind) {
    case 'rate_limited':
    case 'unavailable':
    case 'timeout':
      return { kind, retryable: true };
    case 'content_filtered':
    case 'refusal':
    case 'context_too_long':
      return { kind, retryable: false };
    case 'cancelled':
      return null;
    default:
      return { kind: 'failed', retryable: false };
  }
}

const safetyId = (tenantId: string) =>
  createHash('sha256').update(tenantId).digest('hex').slice(0, 32);

/** ≤ 3 suggestion keys whose tools overlap the tools used and are all offered to this actor. */
export function followUpsFor(
  used: AiToolName[],
  offered: AiToolName[],
  asked: readonly AiSuggestionKey[] = [],
): AiSuggestionKey[] {
  return AI_SUGGESTIONS.filter(
    (s) =>
      !asked.includes(s.key) &&
      s.tools.some((t) => used.includes(t)) &&
      s.tools.every((t) => offered.includes(t)),
  )
    .map((s) => s.key)
    .slice(0, 3);
}

/**
 * The ask loop (§21.4.4, #175): the API runs the tool loop, the gateway makes ONE provider call per
 * step. Emits SSE events through `emit` and ends with exactly one `done` or `error`. The quota is
 * re-checked before every provider call; every call writes one ledger row.
 */
export async function runAsk(i: RunAskInput): Promise<void> {
  const { db, host, auth, body, scope, model, tenant } = i;
  const started = Date.now();
  const askBudget = new AbortController();
  let timedOut = false;
  let clientGone = false;
  const timer = setTimeout(() => {
    timedOut = true;
    askBudget.abort();
  }, AI_LIMITS.askTimeoutMs);
  const onClient = () => {
    clientGone = true;
    askBudget.abort();
  };
  if (i.signal.aborted) onClient();
  else i.signal.addEventListener('abort', onClient, { once: true });

  let terminated = false;
  const emit = (e: AiStreamEvent) => {
    if (terminated) return;
    if (e.type === 'done' || e.type === 'error') terminated = true;
    i.emit(e);
  };
  const errorEvent = (
    code: 'AI_PROVIDER_ERROR' | 'AI_QUOTA_REACHED' | 'AI_NOT_CONFIGURED' | 'INTERNAL',
    message: string,
    details?: unknown,
  ) =>
    emit({
      type: 'error',
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        requestId: i.requestId,
      },
    });

  const stats = {
    steps: 0,
    tools: [] as { name: string; ms: number }[],
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    costMicros: 0,
    outcome: 'ok' as 'ok' | 'error' | 'cancelled',
    errorKind: null as string | null,
    providerRequestIds: [] as string[],
  };

  try {
    const toolSpecs = aiToolsFor(auth);
    const offered = toolSpecs.map((t) => t.name);
    const defs: GatewayToolDefinition[] = toolSpecs.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: toStrictToolJsonSchema(t.name),
    }));
    const branchRows = await db
      .select({
        id: branches.id,
        code: branches.code,
        nameAr: branches.nameAr,
        nameEn: branches.nameEn,
        isActive: branches.isActive,
      })
      .from(branches)
      .where(
        and(
          eq(branches.tenantId, auth.tenantId),
          isNull(branches.deletedAt),
          auth.branchId ? eq(branches.id, auth.branchId) : undefined,
        ),
      )
      .orderBy(asc(branches.code), asc(branches.id));
    const context = buildAskContext({
      now: new Date(),
      timezone: tenant.timezone,
      actor: { role: auth.role, branchId: auth.branchId },
      scopeBranch: scope.branch,
      branches: branchRows,
      locale: body.locale,
      tools: offered,
    });

    const messages: GatewayMessage[] = [];
    for (const h of body.history) {
      if (h.role === 'user') messages.push({ role: 'user', content: h.text });
      else if (h.text)
        messages.push({ role: 'assistant', content: h.text, toolCalls: [], providerState: null });
    }
    messages.push({ role: 'user', content: body.question });

    emit({
      type: 'meta',
      askId: body.id,
      branchId: scope.branchId,
      branch: scope.branch,
      quota: (
        await loadQuota(
          db,
          auth.tenantId,
          tenant.timezone,
          i.config.capMicros,
          i.config.warnThresholdBp,
        )
      ).quota,
    });

    const toolsUsed: AiToolName[] = [];
    let executedTotal = 0;
    let charts = 0;
    let lastFinish: 'stop' | 'length' = 'stop';

    for (let step = 1; step <= AI_LIMITS.maxSteps; step++) {
      if (askBudget.signal.aborted) break;
      if (step >= 2) {
        const q = await loadQuota(
          db,
          auth.tenantId,
          tenant.timezone,
          i.config.capMicros,
          i.config.warnThresholdBp,
        );
        if (q.quota.state === 'reached') {
          stats.outcome = 'error';
          stats.errorKind = 'quota_reached';
          errorEvent('AI_QUOTA_REACHED', 'Monthly AI allowance reached', {
            resetsOn: q.quota.resetsOn,
          });
          return;
        }
      }
      emit({ type: 'status', phase: 'thinking', tool: null });
      stats.steps = step;
      const stepStart = new Date();
      const lastStep = step === AI_LIMITS.maxSteps;
      let writing = false;
      let text = '';
      const calls: GatewayToolCall[] = [];
      let done: Extract<GatewayEvent, { type: 'completed' }> | null = null;
      let failed: Extract<GatewayEvent, { type: 'failed' }> | null = null;

      for await (const ev of host.gateway.stream(
        {
          protocol: 1,
          requestId: `${body.id}:${step}`,
          providerId: model.providerId,
          model: model.modelId,
          instructions: ASSISTANT_INSTRUCTIONS,
          context,
          messages,
          tools: defs,
          toolChoice: lastStep ? 'none' : 'auto',
          maxOutputTokens: model.maxOutputTokens,
          reasoningEffort: model.reasoningEffort,
          responseFormat: { type: 'text' },
          safetyIdentifier: safetyId(auth.tenantId),
        },
        { signal: askBudget.signal },
      )) {
        if (ev.type === 'text_delta') {
          if (!writing) {
            writing = true;
            emit({ type: 'status', phase: 'writing', tool: null });
          }
          text += ev.text;
          emit({ type: 'delta', text: ev.text });
        } else if (ev.type === 'tool_call') calls.push(ev.call);
        else if (ev.type === 'completed') done = ev;
        else failed = ev;
      }

      const month = periodMonthOf(stepStart, tenant.timezone);
      const record = async (
        usage: TokenUsage | null,
        outcome: 'ok' | 'error' | 'cancelled',
        errorKind: AiErrorKindValue | null,
        latencyMs: number,
        providerRequestId: string | null,
      ) => {
        const cost = await recordUsage(db, {
          tenantId: auth.tenantId,
          branchId: scope.branchId,
          userId: auth.userId,
          kind: 'ask',
          requestId: body.id,
          step,
          model,
          usage,
          outcome,
          errorKind,
          latencyMs,
          providerRequestId,
          periodMonth: month,
        });
        stats.costMicros += cost;
        if (usage) {
          stats.inputTokens += usage.inputTokens;
          stats.cachedTokens += usage.cachedInputTokens;
          stats.outputTokens += usage.outputTokens;
        }
        if (providerRequestId) stats.providerRequestIds.push(providerRequestId);
      };

      if (failed) {
        const kind = failed.error.kind;
        const effective: AiErrorKindValue = timedOut && kind === 'cancelled' ? 'timeout' : kind;
        if (effective !== 'not_configured')
          await record(
            failed.usage,
            effective === 'cancelled' ? 'cancelled' : 'error',
            effective,
            failed.latencyMs,
            failed.error.providerRequestId,
          );
        if (effective !== 'cancelled' && effective !== 'not_configured' && !timedOut)
          await recordProviderHealth(db, model.providerId, effective);
        stats.outcome = effective === 'cancelled' ? 'cancelled' : 'error';
        stats.errorKind = effective;
        if (effective === 'not_configured')
          errorEvent('AI_NOT_CONFIGURED', 'AI is not configured', { reason: 'no_key' });
        else {
          const mapped = providerErrorFor(effective);
          if (mapped) errorEvent('AI_PROVIDER_ERROR', 'The AI provider failed', mapped);
        }
        return;
      }
      if (!done) {
        errorEvent('INTERNAL', 'Internal server error');
        stats.outcome = 'error';
        stats.errorKind = 'unknown';
        return;
      }

      if (done.finishReason === 'content_filter') {
        await record(
          done.usage,
          'error',
          'content_filtered',
          done.latencyMs,
          done.providerRequestId,
        );
        stats.outcome = 'error';
        stats.errorKind = 'content_filtered';
        errorEvent('AI_PROVIDER_ERROR', 'The AI provider failed', {
          kind: 'content_filtered',
          retryable: false,
        });
        return;
      }
      await record(done.usage, 'ok', null, done.latencyMs, done.providerRequestId);
      await recordProviderHealth(db, model.providerId, null);
      lastFinish = done.finishReason === 'length' ? 'length' : 'stop';

      if (calls.length === 0 || lastStep) break;

      // ── run the tools of this step ─────────────────────────────────────────────
      const providerState: ProviderState | null = done.providerState;
      messages.push({ role: 'assistant', content: text, toolCalls: calls, providerState });
      let executedThisStep = 0;
      for (const call of calls) {
        let result: AiToolResult;
        let chartKind: 'bar' | 'line' | null = null;
        let ran: Scope | null = null;
        if (
          executedThisStep >= AI_LIMITS.maxToolCallsPerStep ||
          executedTotal >= AI_LIMITS.maxToolCallsPerAsk
        ) {
          result = {
            ok: false,
            tool: call.name as AiToolName,
            error: 'too_many_calls',
            message: 'Too many tool calls; answer with the data you already have.',
          };
        } else {
          emit({
            type: 'status',
            phase: 'tool',
            tool: (AI_TOOL_NAMES as readonly string[]).includes(call.name)
              ? (call.name as AiToolName)
              : null,
          });
          const o = await executeTool(
            db,
            auth,
            { today: tenant.today, timezone: tenant.timezone, scope },
            call.name,
            call.argumentsJson,
            i.log,
            i.requestId,
          );
          executedThisStep++;
          executedTotal++;
          stats.tools.push({ name: call.name, ms: o.ms });
          result = o.result;
          chartKind = o.chartRequest;
          ran = o.scope;
        }
        if (result.ok) {
          if (!toolsUsed.includes(result.tool)) toolsUsed.push(result.tool);
          if (chartKind && charts < AI_LIMITS.maxChartsPerAsk) {
            const chart = buildAiChart(
              result,
              chartKind,
              body.id,
              charts + 1,
              (ran ?? scope).branch,
            );
            if (chart) {
              charts++;
              result.chartShown = true;
              emit({ type: 'chart', chart });
            }
          }
        }
        messages.push({
          role: 'tool',
          callId: call.callId,
          name: call.name,
          output: serializeToolResult(result),
        });
      }
    }

    if (askBudget.signal.aborted) {
      if (timedOut && !clientGone) {
        stats.outcome = 'error';
        stats.errorKind = 'timeout';
        errorEvent('AI_PROVIDER_ERROR', 'The AI request timed out', {
          kind: 'timeout',
          retryable: true,
        });
      } else stats.outcome = 'cancelled';
      return;
    }
    const q = await loadQuota(
      db,
      auth.tenantId,
      tenant.timezone,
      i.config.capMicros,
      i.config.warnThresholdBp,
    );
    emit({
      type: 'done',
      askId: body.id,
      finishReason: lastFinish,
      toolsUsed,
      followUps: followUpsFor(toolsUsed, offered, body.askedSuggestions),
      quota: q.quota as AiQuota,
    });
  } catch (err) {
    stats.outcome = 'error';
    stats.errorKind = 'internal';
    i.log.error({ requestId: i.requestId, errName: (err as Error)?.name }, 'ai.ask_failed');
    errorEvent('INTERNAL', 'Internal server error');
  } finally {
    clearTimeout(timer);
    i.signal.removeEventListener('abort', onClient);
    i.log.info(
      {
        askId: body.id,
        tenantId: auth.tenantId,
        userId: auth.userId,
        scope: scope.branchId ?? 'all',
        steps: stats.steps,
        tools: stats.tools,
        inputTokens: stats.inputTokens,
        cachedInputTokens: stats.cachedTokens,
        outputTokens: stats.outputTokens,
        costMicros: stats.costMicros,
        latencyMs: Date.now() - started,
        outcome: stats.outcome,
        errorKind: stats.errorKind,
        providerRequestIds: stats.providerRequestIds,
      },
      'ai.ask',
    );
  }
}
