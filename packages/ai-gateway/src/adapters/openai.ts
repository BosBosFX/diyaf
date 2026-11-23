import OpenAI from 'openai';
import type {
  ResponseCreateParamsStreaming,
  ResponseInputItem,
  ResponseStreamEvent,
} from 'openai/resources/responses/responses';
import { classify, createAdapterFailure } from '../errors';
import type {
  AdapterCallContext,
  AdapterEvent,
  FinishReason,
  GatewayMessage,
  GatewayRequest,
  JsonValue,
  ProviderAdapter,
  ProviderCredentials,
  TokenUsage,
} from '../types';

/** The slice of the SDK the adapter uses (tests inject a mock through `clientFactory`). */
export type OpenAiClientLike = Pick<OpenAI, 'responses' | 'models'>;

export interface OpenAiAdapterOptions {
  clientFactory?: (credentials: ProviderCredentials) => OpenAiClientLike;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

function defaultClient(c: ProviderCredentials): OpenAiClientLike {
  // baseURL is always explicit so OPENAI_BASE_URL from the environment can never redirect calls.
  return new OpenAI({
    apiKey: c.apiKey ?? '',
    baseURL: c.baseUrl ?? DEFAULT_BASE_URL,
    maxRetries: 0,
    timeout: 90_000,
  });
}

/** Responses API `input` for our messages (§21.1.5). */
export function buildInput(req: GatewayRequest): ResponseInputItem[] {
  const input: ResponseInputItem[] = [];
  if (req.context) input.push({ role: 'developer', content: req.context });
  for (const m of req.messages as GatewayMessage[]) {
    if (m.role === 'user') input.push({ role: 'user', content: m.content });
    else if (m.role === 'tool')
      input.push({ type: 'function_call_output', call_id: m.callId, output: m.output });
    else if (m.providerState?.adapter === 'openai' && Array.isArray(m.providerState.data))
      input.push(...(m.providerState.data as unknown as ResponseInputItem[]));
    else {
      if (m.content) input.push({ role: 'assistant', content: m.content });
      for (const c of m.toolCalls)
        input.push({
          type: 'function_call',
          call_id: c.callId,
          name: c.name,
          arguments: c.argumentsJson,
        });
    }
  }
  return input;
}

export function buildParams(req: GatewayRequest): ResponseCreateParamsStreaming {
  const params: ResponseCreateParamsStreaming = {
    model: req.model,
    instructions: req.instructions,
    input: buildInput(req),
    max_output_tokens: req.maxOutputTokens,
    store: false,
    stream: true,
  };
  if (req.tools.length > 0) {
    params.tools = req.tools.map((t) => ({
      type: 'function' as const,
      name: t.name,
      description: t.description,
      parameters: t.parameters as unknown as { [key: string]: unknown },
      strict: true,
    }));
    params.tool_choice = req.toolChoice;
  }
  if (req.reasoningEffort) {
    params.reasoning = { effort: req.reasoningEffort };
    // Encrypted reasoning items are only valid for reasoning models (effort configured).
    params.include = ['reasoning.encrypted_content'];
  }
  if (req.responseFormat.type === 'json_schema')
    params.text = {
      format: {
        type: 'json_schema',
        name: req.responseFormat.name,
        schema: req.responseFormat.schema as unknown as { [key: string]: unknown },
        strict: true,
      },
    };
  if (req.safetyIdentifier) params.safety_identifier = req.safetyIdentifier;
  return params;
}

function usageOf(
  u:
    | {
        input_tokens: number;
        input_tokens_details?: { cached_tokens?: number } | null;
        output_tokens: number;
        output_tokens_details?: { reasoning_tokens?: number } | null;
      }
    | null
    | undefined,
): TokenUsage | null {
  if (!u) return null;
  const input = u.input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  return {
    inputTokens: input,
    cachedInputTokens: Math.min(input, u.input_tokens_details?.cached_tokens ?? 0),
    outputTokens: output,
    reasoningTokens: Math.min(output, u.output_tokens_details?.reasoning_tokens ?? 0),
  };
}

/** `response.failed` / `error` codes → kinds. The provider's message is never read. */
function kindOfErrorCode(
  code: string | null | undefined,
): Parameters<typeof createAdapterFailure>[0] {
  switch (code) {
    case 'rate_limit_exceeded':
      return 'rate_limited';
    case 'insufficient_quota':
      return 'quota_exhausted';
    case 'server_error':
      return 'unavailable';
    case 'context_length_exceeded':
      return 'context_too_long';
    case 'invalid_prompt':
      return 'bad_request';
    case 'bio_policy':
    case 'misalignment_policy_violation':
    case 'image_content_policy_violation':
      return 'content_filtered';
    default:
      return 'unknown';
  }
}

export function createOpenAiAdapter(options: OpenAiAdapterOptions = {}): ProviderAdapter {
  const makeClient = options.clientFactory ?? defaultClient;
  return {
    info: { kind: 'openai', displayName: 'OpenAI', needsKey: true },

    async *stream(req: GatewayRequest, ctx: AdapterCallContext): AsyncIterable<AdapterEvent> {
      const client = makeClient(ctx.credentials);
      let providerRequestId: string | null = null;
      let events: AsyncIterable<ResponseStreamEvent>;
      try {
        const res = await client.responses
          .create(buildParams(req), { signal: ctx.signal })
          .withResponse();
        providerRequestId = res.request_id ?? null;
        events = res.data;
      } catch (e) {
        throw withRequestId(classify(e), providerRequestId);
      }

      let sawFunctionCall = false;
      let refused = false;
      try {
        for await (const ev of events) {
          switch (ev.type) {
            case 'response.output_text.delta':
              if (ev.delta) yield { type: 'text_delta', text: ev.delta };
              break;
            case 'response.output_item.done':
              if (ev.item.type === 'function_call') {
                sawFunctionCall = true;
                yield {
                  type: 'tool_call',
                  call: {
                    callId: ev.item.call_id,
                    name: ev.item.name,
                    argumentsJson: ev.item.arguments,
                  },
                };
              }
              break;
            case 'response.refusal.done':
              refused = true;
              break;
            case 'response.completed':
            case 'response.incomplete': {
              const r = ev.response;
              const usage = usageOf(r.usage) ?? {
                inputTokens: 0,
                cachedInputTokens: 0,
                outputTokens: 0,
                reasoningTokens: 0,
              };
              if (refused) throw createAdapterFailure('refusal', { providerRequestId }, usage);
              const reason = r.incomplete_details?.reason;
              const finishReason: FinishReason =
                reason === 'content_filter'
                  ? 'content_filter'
                  : reason === 'max_output_tokens'
                    ? 'length'
                    : sawFunctionCall
                      ? 'tool_calls'
                      : 'stop';
              yield {
                type: 'completed',
                finishReason,
                usage,
                providerState: { adapter: 'openai', data: r.output as unknown as JsonValue },
                providerRequestId,
              };
              return;
            }
            case 'response.failed': {
              const r = ev.response;
              throw createAdapterFailure(
                kindOfErrorCode(r.error?.code),
                { providerRequestId },
                usageOf(r.usage),
              );
            }
            case 'error':
              throw createAdapterFailure(kindOfErrorCode(ev.code), { providerRequestId });
            default:
              break; // reasoning, content-part and bookkeeping events carry nothing we need
          }
        }
      } catch (e) {
        throw withRequestId(classify(e), providerRequestId);
      }
      throw createAdapterFailure('unavailable', { providerRequestId }); // stream ended early
    },

    async verify(model: string | null, ctx: AdapterCallContext): Promise<void> {
      const client = makeClient(ctx.credentials);
      try {
        if (model) await client.models.retrieve(model, { signal: ctx.signal });
        else await client.models.list({ signal: ctx.signal });
      } catch (e) {
        throw classify(e);
      }
    },
  };
}

function withRequestId<T extends ReturnType<typeof classify>>(f: T, id: string | null): T {
  if (id !== null && f.info.providerRequestId === null)
    (f.info as { providerRequestId: string | null }).providerRequestId = id;
  return f;
}
