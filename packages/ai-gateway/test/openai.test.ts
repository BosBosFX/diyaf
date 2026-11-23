import { describe, expect, it } from 'vitest';
import {
  buildInput,
  buildParams,
  createOpenAiAdapter,
  type OpenAiClientLike,
} from '../src/adapters/openai';
import { createAiGateway } from '../src/gateway';
import { createProviderRegistry } from '../src/registry';
import type { GatewayEvent, GatewayRequest } from '../src/types';
import { collect, creds, request, silentLogger } from './helpers';

const tool = {
  name: 'get_sales_summary',
  description: 'd',
  parameters: {
    type: 'object' as const,
    properties: { period: { type: 'string' } },
    required: ['period'],
    additionalProperties: false as const,
  },
};

function mockClient(
  events: unknown[] | (() => Promise<never>),
  seen: { params?: Record<string, unknown>; client?: unknown } = {},
): OpenAiClientLike {
  return {
    responses: {
      create: (params: Record<string, unknown>) => {
        seen.params = params;
        return {
          withResponse: async () => {
            if (typeof events === 'function') return events();
            return {
              request_id: 'req_mock',
              data: (async function* () {
                for (const e of events) yield e;
              })(),
            };
          },
        };
      },
    },
    models: {
      retrieve: async (m: string) => {
        if (m === 'missing')
          throw Object.assign(new Error('The model `missing` does not exist sk-zzz'), {
            name: 'NotFoundError',
            status: 404,
          });
        return { id: m };
      },
      list: async () => ({ data: [] }),
    },
  } as unknown as OpenAiClientLike;
}

function run(
  events: unknown[] | (() => Promise<never>),
  req: GatewayRequest = request(),
  seen = {},
): Promise<GatewayEvent[]> {
  const gateway = createAiGateway({
    registry: createProviderRegistry([
      createOpenAiAdapter({ clientFactory: () => mockClient(events, seen) }),
    ]),
    credentials: { resolve: async () => creds({ adapter: 'openai' }) },
    logger: silentLogger,
    sleep: async () => undefined,
  });
  return collect(gateway.stream(req));
}

const usage = {
  input_tokens: 3000,
  input_tokens_details: { cached_tokens: 2048 },
  output_tokens: 400,
  output_tokens_details: { reasoning_tokens: 120 },
};
const completedEv = (output: unknown[], extra: Record<string, unknown> = {}) => ({
  type: 'response.completed',
  response: { id: 'resp_1', output, usage, incomplete_details: null, error: null, ...extra },
});

describe('openai request mapping', () => {
  it('maps instructions, developer context, strict tools, store false, include and safety id', () => {
    const p = buildParams(
      request({
        tools: [tool],
        toolChoice: 'auto',
        reasoningEffort: 'low',
        safetyIdentifier: 'abc',
        messages: [{ role: 'user', content: 'q' }],
      }),
    );
    expect(p).toMatchObject({
      model: 'm',
      instructions: 'be brief',
      store: false,
      stream: true,
      max_output_tokens: 100,
      tool_choice: 'auto',
      reasoning: { effort: 'low' },
      include: ['reasoning.encrypted_content'],
      safety_identifier: 'abc',
    });
    expect(p.tools).toEqual([
      {
        type: 'function',
        name: 'get_sales_summary',
        description: 'd',
        parameters: tool.parameters,
        strict: true,
      },
    ]);
    expect(p.input).toEqual([
      { role: 'developer', content: 'ctx' },
      { role: 'user', content: 'q' },
    ]);
  });

  it('no tools → no tool_choice; no reasoning effort → no include (non-reasoning model)', () => {
    const p = buildParams(request({ tools: [], toolChoice: 'none' }));
    expect(p.tools).toBeUndefined();
    expect(p.tool_choice).toBeUndefined();
    expect(p.include).toBeUndefined();
    expect(p.reasoning).toBeUndefined();
  });

  it('toolChoice none is passed through when tools exist', () => {
    expect(buildParams(request({ tools: [tool], toolChoice: 'none' })).tool_choice).toBe('none');
  });

  it('json_schema response format is strict', () => {
    const p = buildParams(
      request({
        responseFormat: { type: 'json_schema', name: 'insight', schema: tool.parameters },
      }),
    );
    expect(p.text).toEqual({
      format: { type: 'json_schema', name: 'insight', schema: tool.parameters, strict: true },
    });
  });

  it('assistant turn: providerState output items are replayed verbatim, tool messages become function_call_output', () => {
    const items = [
      { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc' },
      {
        type: 'function_call',
        call_id: 'call_1',
        name: 'get_sales_summary',
        arguments: '{"period":"today"}',
        id: 'fc_1',
      },
    ];
    const input = buildInput(
      request({
        context: null,
        messages: [
          { role: 'user', content: 'q' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { callId: 'call_1', name: 'get_sales_summary', argumentsJson: '{"period":"today"}' },
            ],
            providerState: { adapter: 'openai', data: items as never },
          },
          { role: 'tool', callId: 'call_1', name: 'get_sales_summary', output: '{"ok":true}' },
        ],
      }),
    );
    expect(input).toEqual([
      { role: 'user', content: 'q' },
      ...items,
      { type: 'function_call_output', call_id: 'call_1', output: '{"ok":true}' },
    ]);
  });

  it('assistant turn without provider state: text message + function_call items', () => {
    const input = buildInput(
      request({
        context: null,
        messages: [
          {
            role: 'assistant',
            content: 'hello',
            toolCalls: [{ callId: 'c', name: 'n', argumentsJson: '{}' }],
            providerState: null,
          },
          {
            role: 'assistant',
            content: 'plain',
            toolCalls: [],
            providerState: { adapter: 'fake', data: null },
          },
        ],
      }),
    );
    expect(input).toEqual([
      { role: 'assistant', content: 'hello' },
      { type: 'function_call', call_id: 'c', name: 'n', arguments: '{}' },
      { role: 'assistant', content: 'plain' },
    ]);
  });
});

describe('openai stream mapping', () => {
  it('text deltas then completed with usage, state and request id', async () => {
    const output = [{ type: 'message', content: [{ type: 'output_text', text: 'Hi there' }] }];
    const ev = await run([
      { type: 'response.created' },
      { type: 'response.output_text.delta', delta: 'Hi ' },
      { type: 'response.reasoning_summary_text.delta', delta: 'ignored' },
      { type: 'response.output_text.delta', delta: 'there' },
      completedEv(output),
    ]);
    expect(ev.map((e) => e.type)).toEqual(['text_delta', 'text_delta', 'completed']);
    expect(ev[2]).toMatchObject({
      finishReason: 'stop',
      usage: {
        inputTokens: 3000,
        cachedInputTokens: 2048,
        outputTokens: 400,
        reasoningTokens: 120,
      },
      providerState: { adapter: 'openai', data: output },
      providerRequestId: 'req_mock',
      attempts: 1,
    });
  });

  it('function calls come from completed output items, finishReason tool_calls', async () => {
    const fc = {
      type: 'function_call',
      call_id: 'call_9',
      name: 'get_item_sales',
      arguments: '{"period":"this_week"}',
    };
    const ev = await run([
      { type: 'response.output_item.added', item: { ...fc, arguments: '' } },
      { type: 'response.function_call_arguments.delta', delta: '{"per' },
      { type: 'response.function_call_arguments.done', arguments: fc.arguments },
      { type: 'response.output_item.done', item: fc },
      completedEv([fc]),
    ]);
    expect(ev.map((e) => e.type)).toEqual(['tool_call', 'completed']);
    expect(ev[0]).toMatchObject({
      call: { callId: 'call_9', name: 'get_item_sales', argumentsJson: '{"period":"this_week"}' },
    });
    expect(ev[1]).toMatchObject({ finishReason: 'tool_calls' });
  });

  it('response.incomplete: max_output_tokens → length, content_filter → content_filter', async () => {
    const len = await run([
      { type: 'response.output_text.delta', delta: 'cut' },
      {
        ...completedEv([]),
        type: 'response.incomplete',
        response: {
          ...completedEv([]).response,
          incomplete_details: { reason: 'max_output_tokens' },
        },
      },
    ]);
    expect(len.at(-1)).toMatchObject({ type: 'completed', finishReason: 'length' });
    const cf = await run([
      {
        ...completedEv([]),
        type: 'response.incomplete',
        response: { ...completedEv([]).response, incomplete_details: { reason: 'content_filter' } },
      },
    ]);
    expect(cf.at(-1)).toMatchObject({ type: 'completed', finishReason: 'content_filter' });
  });

  it('refusal → failed refusal carrying usage; no provider text', async () => {
    const ev = await run([
      { type: 'response.refusal.done', refusal: 'I cannot help sk-123' },
      completedEv([]),
    ]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      type: 'failed',
      error: { kind: 'refusal' },
      usage: { inputTokens: 3000 },
    });
    expect(JSON.stringify(ev)).not.toContain('sk-123');
  });

  it('response.failed and error events are classified by code, never by message', async () => {
    const f = await run([
      {
        type: 'response.failed',
        response: { error: { code: 'server_error', message: 'oops sk-1' }, usage },
      },
    ]);
    expect(f.at(-1)).toMatchObject({ type: 'failed', error: { kind: 'unavailable' }, attempts: 3 });
    const rl = await run([{ type: 'error', code: 'rate_limit_exceeded', message: 'x' }]);
    expect(rl.at(-1)).toMatchObject({ error: { kind: 'rate_limited' } });
    const q = await run([{ type: 'error', code: 'insufficient_quota', message: 'x' }]);
    expect(q.at(-1)).toMatchObject({ error: { kind: 'quota_exhausted' }, attempts: 1 });
    const policy = await run([
      { type: 'response.failed', response: { error: { code: 'bio_policy', message: 'x' }, usage } },
    ]);
    expect(policy.at(-1)).toMatchObject({ error: { kind: 'content_filtered' } });
    expect(JSON.stringify([f, rl, q, policy])).not.toContain('sk-1');
  });

  it('SDK errors thrown by create() are classified (401 → auth, with request id)', async () => {
    const ev = await run(async () => {
      throw Object.assign(new Error('Incorrect API key provided: sk-proj-abc***'), {
        name: 'AuthenticationError',
        status: 401,
        requestID: 'req_401',
        headers: new Headers(),
      });
    });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      type: 'failed',
      error: { kind: 'auth', httpStatus: 401, providerRequestId: 'req_401' },
    });
    expect(JSON.stringify(ev)).not.toContain('sk-proj');
  });

  it('a 429 with Retry-After is retried (≤ 5 s) before any event', async () => {
    let n = 0;
    const gateway = createAiGateway({
      registry: createProviderRegistry([
        createOpenAiAdapter({
          clientFactory: () =>
            ({
              responses: {
                create: () => ({
                  withResponse: async () => {
                    if (n++ === 0)
                      throw Object.assign(new Error('rate'), {
                        status: 429,
                        headers: new Headers({ 'retry-after': '1' }),
                      });
                    return {
                      request_id: 'r',
                      data: (async function* () {
                        yield completedEv([]);
                      })(),
                    };
                  },
                }),
              },
            }) as unknown as OpenAiClientLike,
        }),
      ]),
      credentials: { resolve: async () => creds({ adapter: 'openai' }) },
      logger: silentLogger,
      sleep: async () => undefined,
    });
    const ev = await collect(gateway.stream(request()));
    expect(ev.at(-1)).toMatchObject({ type: 'completed', attempts: 2 });
  });

  it('passes the credentials key to the client factory only', async () => {
    const seen: string[] = [];
    const gateway = createAiGateway({
      registry: createProviderRegistry([
        createOpenAiAdapter({
          clientFactory: (c) => {
            seen.push(c.apiKey ?? '');
            return mockClient([completedEv([])]);
          },
        }),
      ]),
      credentials: { resolve: async () => creds({ adapter: 'openai' }) },
      logger: silentLogger,
    });
    await collect(gateway.stream(request()));
    expect(seen).toEqual(['sk-secret-key-1234']);
  });

  it('verify: retrieve with a model, list without; failures classified', async () => {
    const gateway = createAiGateway({
      registry: createProviderRegistry([
        createOpenAiAdapter({ clientFactory: () => mockClient([]) }),
      ]),
      credentials: { resolve: async () => creds({ adapter: 'openai' }) },
      logger: silentLogger,
    });
    expect(await gateway.verify({ providerId: 'p1', model: null })).toMatchObject({ ok: true });
    expect(await gateway.verify({ providerId: 'p1', model: 'gpt-x' })).toMatchObject({ ok: true });
    const bad = await gateway.verify({ providerId: 'p1', model: 'missing' });
    expect(bad).toMatchObject({ ok: false, error: { kind: 'model_not_found' } });
    expect(JSON.stringify(bad)).not.toContain('sk-zzz');
  });
});
