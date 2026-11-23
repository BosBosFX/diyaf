import { z } from 'zod';
import { AI_LIMITS } from '../constants';
import { aiToolNameSchema } from './ai-tools';
import { calendarDateSchema, isoDateTimeSchema, uuidSchema } from './common';
import { ERROR_CODES } from './errors';
import { reportBranchSchema } from './reports';

/*
 * M16 «اسأل ضياف» tenant endpoints (ARCHITECTURE §21.4, decisions #181–#187). Contract (architect).
 *
 * All under /api/v1/ai, user JWT with amr=pwd and role in AI_ROLES (owner|admin|manager),
 * `pwc` refused like every route (#165), access blocks first (#158–#160). Branch scope exactly as
 * reports (#98, §19.4 "All"): `resolveReportBranch(auth, branchId)` → a branch-bound actor is
 * locked to its branch (another id → 403 branch_scope), a tenant-wide actor gets all branches
 * (null) or the chosen one. Online-only: nothing here is cached in Dexie or precached.
 * No USD amount is ever returned to a tenant; the quota is a percentage of the cap (#183).
 */

const count = z.number().int().nonnegative();
const signedInt = z.number().int();

// ───────────────────────────── quota + status ─────────────────────────────

export const AI_QUOTA_STATES = ['ok', 'warning', 'reached'] as const;
export type AiQuotaState = (typeof AI_QUOTA_STATES)[number];

/** `aiQuota(spent, cap, warnBp)`: usedBp = floor(spent × 10000 / cap) clamped to 0..10000 (cap 0 → 10000). */
export const aiQuotaSchema = z.object({
  state: z.enum(AI_QUOTA_STATES),
  usedBp: z.number().int().min(0).max(10_000),
  /** First day of next month in the tenant timezone (the cap renews then). */
  resetsOn: calendarDateSchema,
});
export type AiQuota = z.infer<typeof aiQuotaSchema>;

/**
 * GET /ai/status → 200 (never AI_DISABLED: the web needs to know whether to show the launcher).
 * enabled = tenant AI on AND effective config ready AND operator switch on.
 * unavailableReason: 'tenant_disabled' (hide the launcher and the insight card) | 'not_configured'
 * (show the launcher with a "temporarily unavailable" note; covers every AiNotConfiguredReason).
 * tools = aiToolsFor(auth) names (drives the suggestion chips). quota null unless enabled.
 */
export const aiStatusSchema = z.object({
  enabled: z.boolean(),
  unavailableReason: z.enum(['tenant_disabled', 'not_configured']).nullable(),
  insightEnabled: z.boolean(),
  quota: aiQuotaSchema.nullable(),
  tools: z.array(aiToolNameSchema),
});
export type AiStatus = z.infer<typeof aiStatusSchema>;

// ───────────────────────────── ask ─────────────────────────────

/** One earlier turn, held by the client only (never stored server-side, #186). Plain text. */
export const aiHistoryMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(AI_LIMITS.historyTextMaxChars),
});
export type AiHistoryMessage = z.infer<typeof aiHistoryMessageSchema>;

// ───────────────────────────── charts ─────────────────────────────

/**
 * A small chart built by the SERVER from a tool result (never from model text), #182.
 * Title i18n key: `assistant.chart.<tool>.<metric>`. Labels: for date/week/month/hour/weekday the
 * web formats `key` in the UI language (labelAr/labelEn null); for text (items, categories,
 * branches, payment methods, accounts) the names are given in both languages.
 * value: integer halalas when unit = 'halalas', else a count.
 */
export const AI_CHART_METRICS = [
  'net_sales',
  'sales',
  'invoices',
  'quantity',
  'revenue',
  'amount',
  'expenses',
] as const;
export type AiChartMetric = (typeof AI_CHART_METRICS)[number];

export const aiChartSchema = z.object({
  /** `${askId}:${n}` (n = 1, 2). */
  id: z.string(),
  kind: z.enum(['bar', 'line']),
  tool: aiToolNameSchema,
  metric: z.enum(AI_CHART_METRICS),
  unit: z.enum(['halalas', 'count']),
  /** date = 'YYYY-MM-DD'; week = its first day 'YYYY-MM-DD'; month = 'YYYY-MM'; hour = '0'..'23'; weekday = '0'..'6' (0 Sunday); text = an id/code. */
  labelType: z.enum(['date', 'week', 'month', 'hour', 'weekday', 'text']),
  period: z.object({ from: calendarDateSchema, to: calendarDateSchema }),
  /** null = all branches. */
  branch: reportBranchSchema.nullable(),
  points: z
    .array(
      z.object({
        key: z.string(),
        labelAr: z.string().nullable(),
        labelEn: z.string().nullable(),
        value: signedInt,
      }),
    )
    .max(AI_LIMITS.chartMaxPoints),
});
export type AiChart = z.infer<typeof aiChartSchema>;

// ───────────────────────────── suggestions ─────────────────────────────

/**
 * Suggested-question chips (#186): a static catalogue, rendered from i18n
 * `assistant.suggestions.<key>` (the chip's localised text is sent as the question). A chip shows
 * only when every tool in `tools` is in GET /ai/status `tools`. `followUps` = what `done` offers
 * after an answer that used `after` tools (server picks ≤ 3, never one listed in the ask body's
 * `askedSuggestions`, #194: the server cannot match localised chip text in `history` to keys).
 */
export const AI_SUGGESTIONS = [
  { key: 'today_vs_yesterday', tools: ['get_sales_summary'], start: true },
  { key: 'best_items_week', tools: ['get_item_sales'], start: true },
  { key: 'busiest_hours', tools: ['get_sales_by_time'], start: true },
  { key: 'compare_branches_month', tools: ['compare_branches'], start: true },
  { key: 'slow_items_month', tools: ['get_item_sales'], start: false },
  { key: 'sales_trend_30_days', tools: ['get_sales_summary'], start: true },
  { key: 'payment_mix_week', tools: ['get_payment_methods'], start: false },
  { key: 'expenses_month', tools: ['get_expenses'], start: false },
  { key: 'vat_last_month', tools: ['get_vat_summary'], start: false },
  { key: 'profit_last_month', tools: ['get_profit_and_loss'], start: true },
  { key: 'shift_variances_month', tools: ['get_shift_variances'], start: false },
  { key: 'categories_month', tools: ['get_category_sales'], start: false },
  { key: 'busiest_weekdays', tools: ['get_sales_by_time'], start: false },
] as const satisfies readonly {
  key: string;
  tools: readonly z.infer<typeof aiToolNameSchema>[];
  start: boolean;
}[];
export type AiSuggestionKey = (typeof AI_SUGGESTIONS)[number]['key'];
export const aiSuggestionKeySchema = z.enum(
  AI_SUGGESTIONS.map((s) => s.key) as [AiSuggestionKey, ...AiSuggestionKey[]],
);

// ───────────────────────────── ask body ─────────────────────────────

/**
 * POST /ai/ask (Content-Type application/json, Accept text/event-stream).
 * Pre-stream errors are normal JSON envelopes with their HTTP status (400 VALIDATION_FAILED,
 * 401, 403 FORBIDDEN/branch_scope/AI_DISABLED, 429 RATE_LIMITED {AiRateLimitDetails} /
 * AI_QUOTA_REACHED, 503 AI_NOT_CONFIGURED). After the 200 every outcome is an SSE event
 * (aiStreamEventSchema); the stream always ends with exactly one `done` or `error` event.
 */
export const aiAskBodySchema = z.object({
  /** Client UUIDv7 for this ask (correlation + ai_usage.request_id). A reused id → 409 id_exists. */
  id: uuidSchema,
  question: z.string().trim().min(1).max(AI_LIMITS.questionMaxChars),
  /** Oldest first; the client keeps at most AI_LIMITS.historyMaxMessages. Tool data is never replayed. */
  history: z.array(aiHistoryMessageSchema).max(AI_LIMITS.historyMaxMessages),
  /** The back-office branch scope (listBranchParam): null = actor default (BB own, TW all). */
  branchId: uuidSchema.nullable(),
  /** UI language: tie-breaker for the reply language and for chart labels. */
  locale: z.enum(['ar', 'en']),
  /**
   * Suggestion chips already asked in this conversation segment (since the last scope divider or
   * "New chat"), INCLUDING this ask's own chip when the question came from one (#194). The server
   * leaves them out of `done.followUps`. Optional for backward compatibility: absent = []. Unknown
   * keys are a 400 like any invalid field; duplicates are harmless. Typed questions add nothing.
   */
  askedSuggestions: z.array(aiSuggestionKeySchema).max(AI_SUGGESTIONS.length).optional(),
});
export type AiAskBody = z.infer<typeof aiAskBodySchema>;

// ───────────────────────────── SSE events of POST /ai/ask ─────────────────────────────

/**
 * Wire format: `event: <type>\ndata: <JSON of the event object>\n\n`, plus `: ping` comments every
 * AI_LIMITS.pingIntervalMs. Order: meta → (status | delta | chart)* → done | error.
 */
export const aiStreamMetaSchema = z.object({
  type: z.literal('meta'),
  askId: uuidSchema,
  /** The effective scope of the ask (null = all branches). */
  branchId: uuidSchema.nullable(),
  branch: reportBranchSchema.nullable(),
  quota: aiQuotaSchema,
});

/** What the assistant is doing (the UI shows "Checking sales…" from i18n `assistant.status.<tool>`). */
export const aiStreamStatusSchema = z.object({
  type: z.literal('status'),
  phase: z.enum(['thinking', 'tool', 'writing']),
  tool: aiToolNameSchema.nullable(),
});

/** A piece of the answer text (the UI appends; plain text with the §21.7 markdown subset). */
export const aiStreamDeltaSchema = z.object({ type: z.literal('delta'), text: z.string() });

export const aiStreamChartSchema = z.object({ type: z.literal('chart'), chart: aiChartSchema });

export const aiStreamDoneSchema = z.object({
  type: z.literal('done'),
  askId: uuidSchema,
  /** stop = complete; length = the model hit max_output_tokens (the UI marks the answer cut short). */
  finishReason: z.enum(['stop', 'length']),
  toolsUsed: z.array(aiToolNameSchema),
  followUps: z.array(aiSuggestionKeySchema).max(3),
  /** After this ask's cost was recorded. */
  quota: aiQuotaSchema,
});

/**
 * Terminal error after the stream started. code ∈ AI_PROVIDER_ERROR (details AiProviderErrorDetails),
 * AI_QUOTA_REACHED (the cap was reached between two steps), AI_NOT_CONFIGURED, INTERNAL.
 * Text already streamed stays visible, marked incomplete.
 */
export const aiStreamErrorSchema = z.object({
  type: z.literal('error'),
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});

export const aiStreamEventSchema = z.discriminatedUnion('type', [
  aiStreamMetaSchema,
  aiStreamStatusSchema,
  aiStreamDeltaSchema,
  aiStreamChartSchema,
  aiStreamDoneSchema,
  aiStreamErrorSchema,
]);
export type AiStreamEvent = z.infer<typeof aiStreamEventSchema>;
export const AI_STREAM_EVENT_TYPES = ['meta', 'status', 'delta', 'chart', 'done', 'error'] as const;
export type AiStreamEventType = (typeof AI_STREAM_EVENT_TYPES)[number];

// ───────────────────────────── daily insight ─────────────────────────────

/** GET /ai/insight?branchId= (same scope rule). JSON, not a stream. */
export const aiInsightQuerySchema = z.object({ branchId: uuidSchema.optional() });
export type AiInsightQuery = z.infer<typeof aiInsightQuerySchema>;

export const AI_INSIGHT_HIGHLIGHT_KINDS = [
  'day_vs_normal', // yesterday vs the same weekday of the previous 4 weeks
  'week_vs_last_week', // last 7 days vs the 7 before
  'rising_item', // fastest-growing item, last 7 vs previous 7 days
  'top_item', // best seller yesterday
  'peak_hour', // busiest hour yesterday
] as const;
export type AiInsightHighlightKind = (typeof AI_INSIGHT_HIGHLIGHT_KINDS)[number];

/** Deterministic numbers for the card (from InsightFacts via insightHighlights; the model never makes them). */
export const aiInsightHighlightSchema = z.object({
  kind: z.enum(AI_INSIGHT_HIGHLIGHT_KINDS),
  direction: z.enum(['up', 'down', 'flat']),
  /** Signed basis points of change (e.g. 2340 = +23.4 %), when the highlight is a change. */
  changeBp: signedInt.nullable(),
  /** Halalas (net sales / sales) when relevant. */
  amount: signedInt.nullable(),
  /** Quantity or invoice count when relevant. */
  count: count.nullable(),
  /** peak_hour: 0..23 local hour. */
  hour: z.number().int().min(0).max(23).nullable(),
  /** rising_item / top_item. */
  item: z.object({ nameAr: z.string(), nameEn: z.string() }).nullable(),
});
export type AiInsightHighlight = z.infer<typeof aiInsightHighlightSchema>;

const insightText = z.object({
  title: z.string().min(1).max(AI_LIMITS.insightTitleMaxChars),
  body: z.string().min(1).max(AI_LIMITS.insightBodyMaxChars),
});

/**
 * Model output contract of the insight call (strict json_schema response format, one call, no
 * tools). Both languages at once so the AR/EN toggle needs no second call (#185).
 */
export const aiInsightModelOutputSchema = z.strictObject({ ar: insightText, en: insightText });
export type AiInsightModelOutput = z.infer<typeof aiInsightModelOutputSchema>;

/**
 * GET /ai/insight response (200 for every state; HTTP errors only for auth/role/scope/validation).
 * - ready: cached text for (tenant, scope, today); `subjectDate` = the day it describes (yesterday).
 * - pending: another request is generating it; poll again after retryAfterMs.
 * - no_data: fewer than AI_INSIGHT_MIN_HISTORY_DAYS active days in scope (no model call).
 * - disabled: tenant AI off or insight off (the card is hidden).
 * - unavailable: quota reached / not configured / provider failed (retryAfterMs null = not today).
 */
export const aiInsightResponseSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    businessDate: calendarDateSchema,
    subjectDate: calendarDateSchema,
    branchId: uuidSchema.nullable(),
    branch: reportBranchSchema.nullable(),
    generatedAt: isoDateTimeSchema,
    ar: insightText,
    en: insightText,
    highlights: z.array(aiInsightHighlightSchema).max(3),
  }),
  z.object({ state: z.literal('pending'), retryAfterMs: z.number().int().positive() }),
  z.object({ state: z.literal('no_data') }),
  z.object({ state: z.literal('disabled') }),
  z.object({
    state: z.literal('unavailable'),
    reason: z.enum(['quota', 'not_configured', 'provider_error']),
    retryAfterMs: z.number().int().positive().nullable(),
  }),
]);
export type AiInsightResponse = z.infer<typeof aiInsightResponseSchema>;
