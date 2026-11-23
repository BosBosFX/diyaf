import type {
  AdapterCallContext,
  AdapterEvent,
  GatewayEvent,
  GatewayLogger,
  GatewayRequest,
  ProviderAdapter,
  ProviderCredentials,
} from '../src/types';

export const silentLogger: GatewayLogger & {
  lines: { msg: string; obj: Record<string, unknown> }[];
} = {
  lines: [],
  info(obj, msg) {
    this.lines.push({ msg, obj });
  },
  warn(obj, msg) {
    this.lines.push({ msg, obj });
  },
  error(obj, msg) {
    this.lines.push({ msg, obj });
  },
};

export function request(over: Partial<GatewayRequest> = {}): GatewayRequest {
  return {
    protocol: 1,
    requestId: 'r1',
    providerId: 'p1',
    model: 'm',
    instructions: 'be brief',
    context: 'ctx',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [],
    toolChoice: 'auto',
    maxOutputTokens: 100,
    reasoningEffort: null,
    responseFormat: { type: 'text' },
    safetyIdentifier: null,
    ...over,
  };
}

export const creds = (over: Partial<ProviderCredentials> = {}): ProviderCredentials => ({
  providerId: 'p1',
  adapter: 'test',
  apiKey: 'sk-secret-key-1234',
  baseUrl: null,
  ...over,
});

export async function collect(it: AsyncIterable<GatewayEvent>): Promise<GatewayEvent[]> {
  const out: GatewayEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

export const completed: AdapterEvent = {
  type: 'completed',
  finishReason: 'stop',
  usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, reasoningTokens: 0 },
  providerState: null,
  providerRequestId: 'req_1',
};

/** An adapter whose every attempt is scripted: a function returning the events (or throwing). */
export function scripted(
  attempts: ((ctx: AdapterCallContext) => AsyncIterable<AdapterEvent>)[],
  info: Partial<ProviderAdapter['info']> = {},
): ProviderAdapter & { calls: number } {
  const a = {
    calls: 0,
    info: { kind: 'test', displayName: 'Test', needsKey: true, ...info },
    stream(_req: GatewayRequest, ctx: AdapterCallContext) {
      const fn = attempts[Math.min(a.calls, attempts.length - 1)];
      a.calls++;
      if (!fn) throw new Error('no script');
      return fn(ctx);
    },
    async verify() {},
  };
  return a;
}
