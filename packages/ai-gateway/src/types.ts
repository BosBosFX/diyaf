/*
 * @diyaf/ai-gateway — public contract (ARCHITECTURE §21.1, decisions #174–#177). Contract file
 * (architect); M16.1 (backend-dev) creates the package around it (package.json, tsconfig, index.ts,
 * gateway.ts, registry.ts, retry.ts, errors.ts, adapters/openai.ts, adapters/fake.ts, tests).
 *
 * BOUNDARY (enforced by ESLint no-restricted-imports + test/boundary.test.ts):
 *   - This package never touches a database, the file system or the tenant domain. It imports only
 *     `openai` (and future provider SDKs), relative files and `node:` built-ins other than
 *     node:fs, node:child_process, node:net, node:http(s). Never `@diyaf/shared`, `@diyaf/api`,
 *     drizzle-orm, pg, fastify, or a path into apps/.
 *   - It sees only: credentials resolved through `CredentialResolver`, the request (instructions,
 *     context, messages, tool DEFINITIONS, tool RESULTS as strings) and the provider's answer.
 *     It never executes tools: the API runs the tool loop (#175).
 *   - Every type that crosses the seam (GatewayRequest, GatewayEvent, GatewayVerifyResult,
 *     AdapterInfo) is plain JSON-serialisable data (no Date, class, function, Error or undefined
 *     inside arrays). That is what lets `AiGateway` become HTTP later as a move, not a rewrite:
 *       POST /v1/stream   body GatewayRequest → text/event-stream, one SSE event per GatewayEvent
 *                         (`event: <type>`, `data: <json>`), the last one terminal;
 *       POST /v1/verify   body { providerId, model } → GatewayVerifyResult;
 *       GET  /v1/adapters → AdapterInfo[];
 *     authenticated with a service token, and a `createHttpAiGateway(url, token): AiGateway`
 *     client in this package. The API's call sites do not change.
 */

/** Bumped on any breaking change of the seam types. */
export const GATEWAY_PROTOCOL_VERSION = 1 as const;

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Registry key of an adapter ('openai', 'fake', later 'anthropic', 'azure-openai', …). */
export type AdapterKind = string;

// ───────────────────────────── request ─────────────────────────────

/**
 * Strict JSON Schema of a tool's parameters: an object whose every property is in `required`,
 * `additionalProperties: false`, optional values expressed as a null union. Produced by the API
 * from the shared zod schemas; adapters pass it through (strict mode on).
 */
export interface JsonSchemaObject {
  type: 'object';
  properties: { [name: string]: JsonValue };
  required: string[];
  additionalProperties: false;
  description?: string;
}

export interface GatewayToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchemaObject;
}

export interface GatewayToolCall {
  /** Provider call id; echoed back in the matching `tool` message. */
  callId: string;
  name: string;
  /** Raw JSON text of the arguments, exactly as the model produced it (the API parses + validates). */
  argumentsJson: string;
}

/**
 * Opaque per-adapter continuation data that must be sent back with the assistant turn it came
 * from (OpenAI: the output items of that response, e.g. reasoning items with encrypted content,
 * because requests run with store: false). The API stores it in memory for the duration of one ask
 * and never inspects, logs or persists it.
 */
export interface ProviderState {
  adapter: AdapterKind;
  data: JsonValue;
}

export type GatewayMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      toolCalls: GatewayToolCall[];
      providerState: ProviderState | null;
    }
  | { role: 'tool'; callId: string; name: string; output: string };

export type GatewayResponseFormat =
  | { type: 'text' }
  /** Strict structured output (used by the daily insight). */
  | { type: 'json_schema'; name: string; schema: JsonSchemaObject };

export interface GatewayRequest {
  protocol: typeof GATEWAY_PROTOCOL_VERSION;
  /** Caller correlation id (the API's ask/insight id + step), only for logs. */
  requestId: string;
  /** Configured provider instance (the API's ai_providers.id); credentials come from the resolver. */
  providerId: string;
  /** Provider wire model id, e.g. 'gpt-6.2-sol'. */
  model: string;
  /**
   * The STABLE system prompt. Together with `tools` it forms the cacheable prefix: callers must keep
   * it byte-identical across calls (no dates, names or ids in it).
   */
  instructions: string;
  /** Per-request context (today's date, scope, branch list, UI language): sent right after the instructions as a developer/system message. */
  context: string | null;
  messages: GatewayMessage[];
  /** Order is significant for prompt caching: keep it stable. Empty = no tools. */
  tools: GatewayToolDefinition[];
  toolChoice: 'auto' | 'none';
  maxOutputTokens: number;
  reasoningEffort: 'minimal' | 'low' | 'medium' | 'high' | null;
  responseFormat: GatewayResponseFormat;
  /** Opaque, non-personal end-user id for provider abuse monitoring (the API sends sha256 of the tenant id, hex, first 32). */
  safetyIdentifier: string | null;
}

// ───────────────────────────── results ─────────────────────────────

/** Normalised usage of ONE provider call. */
export interface TokenUsage {
  /** Total input tokens including cached ones. */
  inputTokens: number;
  cachedInputTokens: number;
  /** Total output tokens including reasoning tokens. */
  outputTokens: number;
  reasoningTokens: number;
}

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'content_filter';

/** Mirrors AI_ERROR_KINDS in @diyaf/shared (the API's enum test asserts equality). */
export type AiErrorKind =
  | 'auth'
  | 'permission'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'unavailable'
  | 'timeout'
  | 'content_filtered'
  | 'refusal'
  | 'context_too_long'
  | 'bad_request'
  | 'model_not_found'
  | 'not_configured'
  | 'cancelled'
  | 'unknown';

export interface GatewayErrorInfo {
  kind: AiErrorKind;
  /** The gateway's own verdict (rate_limited, unavailable, timeout → true; everything else false). */
  retryable: boolean;
  /**
   * A FIXED English message per kind written by the gateway. Never the provider's text (provider
   * auth errors echo part of the key), never a prompt.
   */
  message: string;
  httpStatus: number | null;
  providerRequestId: string | null;
  /** From a provider Retry-After header, when present. */
  retryAfterMs: number | null;
}

/**
 * Events of `AiGateway.stream`. Zero or more text_delta / tool_call, then EXACTLY ONE terminal
 * event (`completed` or `failed`); nothing after it. A tool_call is emitted only once its
 * arguments are complete. Text and tool calls may both occur in one call.
 */
export type GatewayEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call'; call: GatewayToolCall }
  | {
      type: 'completed';
      finishReason: FinishReason;
      usage: TokenUsage;
      /** Send back on the assistant message of this turn (null when the adapter needs none). */
      providerState: ProviderState | null;
      providerRequestId: string | null;
      latencyMs: number;
      /** 1 + retries performed. */
      attempts: number;
    }
  | {
      type: 'failed';
      error: GatewayErrorInfo;
      /** Usage if the provider reported any before failing (else null = unknown, recorded as 0). */
      usage: TokenUsage | null;
      latencyMs: number;
      attempts: number;
    };

export interface GatewayVerifyResult {
  ok: boolean;
  error: GatewayErrorInfo | null;
  latencyMs: number;
}

export interface AdapterInfo {
  kind: AdapterKind;
  displayName: string;
  /** false = works without an API key (the fake adapter). */
  needsKey: boolean;
}

// ───────────────────────────── the seam ─────────────────────────────

/**
 * What the API depends on. In-process now (createAiGateway); an HTTP client later.
 * - stream: never rejects/throws once iteration starts; every failure is a `failed` event.
 *   Retries (§21.1.4) happen only BEFORE the first text_delta/tool_call; a retry is invisible to
 *   the caller except in `attempts`. Aborting `signal` ends the stream with failed/cancelled.
 * - verify: a no-token check of the credentials (and the model when given), e.g. OpenAI
 *   models.retrieve(model) / models.list(). Never throws.
 */
export interface AiGateway {
  stream(req: GatewayRequest, opts?: { signal?: AbortSignal }): AsyncIterable<GatewayEvent>;
  verify(
    input: { providerId: string; model: string | null },
    opts?: { signal?: AbortSignal },
  ): Promise<GatewayVerifyResult>;
  adapters(): AdapterInfo[];
}

/** Decrypted credentials for one provider instance, resolved per call (never cached by the gateway). */
export interface ProviderCredentials {
  providerId: string;
  adapter: AdapterKind;
  /** null when not set (fine for needsKey = false adapters; else the call fails with not_configured). */
  apiKey: string | null;
  /** null = the adapter's default endpoint. */
  baseUrl: string | null;
}

/**
 * Implemented by the HOST (the API: ai_providers row + key-store decrypt). null = unknown,
 * deleted or disabled provider → `failed` { kind: 'not_configured' }. When the gateway is extracted,
 * the service supplies its own implementation; the gateway code does not change.
 */
export interface CredentialResolver {
  resolve(providerId: string): Promise<ProviderCredentials | null>;
}

/** pino-compatible subset. The gateway logs kinds, statuses, ids, latencies and token counts only. */
export interface GatewayLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

// ───────────────────────────── adapters + registry ─────────────────────────────

export interface AdapterCallContext {
  credentials: ProviderCredentials;
  /** Aborted on caller abort and on the gateway's timeouts. */
  signal: AbortSignal;
  logger: GatewayLogger;
}

/** What an adapter yields: the gateway adds latency/attempts and enforces the one-terminal rule. */
export type AdapterEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call'; call: GatewayToolCall }
  | {
      type: 'completed';
      finishReason: FinishReason;
      usage: TokenUsage;
      providerState: ProviderState | null;
      providerRequestId: string | null;
    };

/**
 * One provider family. stream() performs ONE provider call (no retries inside: the SDK's own retries
 * are disabled, e.g. `new OpenAI({ maxRetries: 0 })`). On failure it throws an `AdapterFailure`
 * (classified); any other thrown value is classified by the gateway as `unknown`.
 */
export interface ProviderAdapter {
  readonly info: AdapterInfo;
  stream(req: GatewayRequest, ctx: AdapterCallContext): AsyncIterable<AdapterEvent>;
  /** Throws AdapterFailure when the credentials/model are not usable. */
  verify(model: string | null, ctx: AdapterCallContext): Promise<void>;
}

/** The error shape adapters throw (`isAdapterFailure(e)` type guard in errors.ts). */
export interface AdapterFailure extends Error {
  readonly name: 'AdapterFailure';
  readonly info: Omit<GatewayErrorInfo, 'message'>;
  readonly usage: TokenUsage | null;
}

export interface ProviderRegistry {
  /** Throws on a duplicate kind. */
  register(adapter: ProviderAdapter): void;
  get(kind: AdapterKind): ProviderAdapter | undefined;
  list(): AdapterInfo[];
}

export interface GatewayOptions {
  registry: ProviderRegistry;
  credentials: CredentialResolver;
  logger: GatewayLogger;
  /** Retries before the first streamed event (default 2 = AI_LIMITS.providerRetries). */
  retries?: number;
  /** Defaults 20 000 / 30 000 / 90 000 ms. */
  firstByteTimeoutMs?: number;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** Injectable for tests. */
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
}

// ───────────────────────────── fake adapter (tests, e2e, demo without a key) ─────────────────────────────

/**
 * The fake adapter is domain-free: the HOST injects the script (apps/api/src/ai/fake-script.ts
 * knows the tools and the insight format). Deterministic: same request → same step.
 */
export type FakeStep =
  | { kind: 'tool_calls'; calls: { name: string; argumentsJson: string }[]; text?: string }
  | { kind: 'text'; text: string; finishReason?: 'stop' | 'length' }
  | { kind: 'error'; error: AiErrorKind };

export interface FakeScript {
  next(req: GatewayRequest): FakeStep;
}

export interface FakeAdapterOptions {
  script: FakeScript;
  /** Delay between streamed text chunks (≈ 3 words); default 0 (tests), env AI_FAKE_DELAY_MS in dev/demo. */
  chunkDelayMs?: number;
}

// ───────────────────────────── factories (implemented in M16.1) ─────────────────────────────

/** src/registry.ts */
export type CreateProviderRegistry = (adapters?: ProviderAdapter[]) => ProviderRegistry;
/** src/gateway.ts */
export type CreateAiGateway = (opts: GatewayOptions) => AiGateway;
/** src/adapters/openai.ts — `openai` npm Responses API, store: false, strict function tools. */
export type CreateOpenAiAdapter = () => ProviderAdapter;
/**
 * src/adapters/fake.ts — usage is synthetic and deterministic: inputTokens = ceil(chars/4) of
 * instructions + context + messages + JSON.stringify(tools); cachedInputTokens = the
 * instructions + tools part when the request has ≥ 1 assistant message, else 0; outputTokens =
 * ceil(chars/4) of the emitted text + argument JSON; reasoningTokens 0; providerRequestId
 * `fake-<requestId>`.
 */
export type CreateFakeAdapter = (opts: FakeAdapterOptions) => ProviderAdapter;
