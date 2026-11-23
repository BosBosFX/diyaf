import { createAdapterFailure } from '../errors';
import { defaultSleep } from '../retry';
import type {
  AdapterEvent,
  AdapterCallContext,
  CreateFakeAdapter,
  GatewayMessage,
  GatewayRequest,
  TokenUsage,
} from '../types';

const ceil4 = (chars: number) => Math.ceil(chars / 4);

function messageChars(m: GatewayMessage): number {
  if (m.role === 'user') return m.content.length;
  if (m.role === 'tool') return m.output.length;
  return m.content.length + m.toolCalls.reduce((n, c) => n + c.argumentsJson.length, 0);
}

/** Deterministic synthetic usage (see CreateFakeAdapter's JSDoc in types.ts). */
export function fakeUsage(req: GatewayRequest, emittedChars: number): TokenUsage {
  const toolsChars = JSON.stringify(req.tools).length;
  const prefix = req.instructions.length + toolsChars;
  const total =
    prefix + (req.context?.length ?? 0) + req.messages.reduce((n, m) => n + messageChars(m), 0);
  const hasAssistant = req.messages.some((m) => m.role === 'assistant');
  return {
    inputTokens: ceil4(total),
    cachedInputTokens: hasAssistant ? ceil4(prefix) : 0,
    outputTokens: ceil4(emittedChars),
    reasoningTokens: 0,
  };
}

/** ≈ 3 words per chunk, whitespace kept so the chunks concatenate to the original text. */
export function chunkText(text: string): string[] {
  const parts = text.match(/\S+\s*|\s+/g) ?? [];
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 3) out.push(parts.slice(i, i + 3).join(''));
  return out;
}

export const createFakeAdapter: CreateFakeAdapter = (opts) => ({
  info: { kind: 'fake', displayName: 'Demo (fake)', needsKey: false },

  async *stream(req: GatewayRequest, ctx: AdapterCallContext): AsyncIterable<AdapterEvent> {
    const providerRequestId = `fake-${req.requestId}`;
    const step = opts.script.next(req);
    if (step.kind === 'error') throw createAdapterFailure(step.error, { providerRequestId });

    let emitted = 0;
    if (step.kind === 'text' || (step.kind === 'tool_calls' && step.text)) {
      const text = step.text ?? '';
      const chunks = chunkText(text);
      for (let i = 0; i < chunks.length; i++) {
        if (ctx.signal.aborted) throw createAdapterFailure('cancelled', { providerRequestId });
        if (i > 0 && (opts.chunkDelayMs ?? 0) > 0)
          await defaultSleep(opts.chunkDelayMs ?? 0, ctx.signal);
        const chunk = chunks[i] ?? '';
        emitted += chunk.length;
        yield { type: 'text_delta', text: chunk };
      }
    }
    if (step.kind === 'tool_calls') {
      for (const c of step.calls) emitted += c.argumentsJson.length;
      for (const [i, c] of step.calls.entries())
        yield {
          type: 'tool_call',
          call: {
            callId: `fake-${req.requestId}-${i + 1}`,
            name: c.name,
            argumentsJson: c.argumentsJson,
          },
        };
    }
    yield {
      type: 'completed',
      finishReason: step.kind === 'tool_calls' ? 'tool_calls' : (step.finishReason ?? 'stop'),
      usage: fakeUsage(req, emitted),
      providerState: null,
      providerRequestId,
    };
  },

  async verify(): Promise<void> {
    // nothing to check: the fake adapter needs no credentials
  },
});
