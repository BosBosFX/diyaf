import { describe, expect, it } from 'vitest';
import { chunkText, createFakeAdapter } from '../src/adapters/fake';
import { createAiGateway } from '../src/gateway';
import { createProviderRegistry } from '../src/registry';
import type { FakeStep, GatewayEvent } from '../src/types';
import { collect, creds, request, silentLogger } from './helpers';

function run(step: FakeStep, req = request()): Promise<GatewayEvent[]> {
  const gateway = createAiGateway({
    registry: createProviderRegistry([createFakeAdapter({ script: { next: () => step } })]),
    credentials: { resolve: async () => creds({ adapter: 'fake', apiKey: null }) },
    logger: silentLogger,
    sleep: async () => undefined,
  });
  return collect(gateway.stream(req));
}

describe('fake adapter', () => {
  it('streams text in ~3-word chunks that concatenate to the text', async () => {
    const text = 'Sales were 1,234.50 SAR today, up from yesterday.\n- one\n- two';
    const ev = await run({ kind: 'text', text });
    const deltas = ev
      .filter((e) => e.type === 'text_delta')
      .map((e) => (e.type === 'text_delta' ? e.text : ''));
    expect(deltas.length).toBeGreaterThan(2);
    expect(deltas.join('')).toBe(text);
    expect(chunkText('a b c d e f g')).toEqual(['a b c ', 'd e f ', 'g']);
    expect(ev.at(-1)).toMatchObject({
      type: 'completed',
      finishReason: 'stop',
      providerRequestId: 'fake-r1',
    });
  });

  it('tool_calls: deterministic call ids, finishReason tool_calls', async () => {
    const ev = await run({
      kind: 'tool_calls',
      calls: [
        { name: 'a', argumentsJson: '{"x":1}' },
        { name: 'b', argumentsJson: '{}' },
      ],
    });
    expect(
      ev.filter((e) => e.type === 'tool_call').map((e) => (e.type === 'tool_call' ? e.call : null)),
    ).toEqual([
      { callId: 'fake-r1-1', name: 'a', argumentsJson: '{"x":1}' },
      { callId: 'fake-r1-2', name: 'b', argumentsJson: '{}' },
    ]);
    expect(ev.at(-1)).toMatchObject({ type: 'completed', finishReason: 'tool_calls' });
  });

  it('length finish reason', async () => {
    expect((await run({ kind: 'text', text: 'cut', finishReason: 'length' })).at(-1)).toMatchObject(
      { finishReason: 'length' },
    );
  });

  it('error step → one failed event with the kind (retryable kinds retried by the gateway)', async () => {
    const ev = await run({ kind: 'error', error: 'content_filtered' });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      type: 'failed',
      attempts: 1,
      error: { kind: 'content_filtered', retryable: false },
    });
    const un = await run({ kind: 'error', error: 'unavailable' });
    expect(un[0]).toMatchObject({ type: 'failed', attempts: 3, error: { kind: 'unavailable' } });
  });

  it('synthetic usage follows the documented formula', async () => {
    const req = request({
      instructions: 'x'.repeat(40),
      context: 'y'.repeat(8),
      messages: [{ role: 'user', content: 'z'.repeat(12) }],
    });
    const [, done] = await run({ kind: 'text', text: 'w'.repeat(10) }, req);
    // input = ceil((40 + 2 ("[]") + 8 + 12) / 4) = 16, cached 0 (no assistant message), output ceil(10/4) = 3
    expect(done).toMatchObject({
      usage: { inputTokens: 16, cachedInputTokens: 0, outputTokens: 3, reasoningTokens: 0 },
    });
    const withAssistant = request({
      instructions: 'x'.repeat(40),
      context: null,
      messages: [
        { role: 'user', content: 'q' },
        { role: 'assistant', content: 'a', toolCalls: [], providerState: null },
      ],
    });
    const ev = await run({ kind: 'text', text: 'ok' }, withAssistant);
    const c = ev.at(-1);
    expect(c).toMatchObject({ usage: { cachedInputTokens: 11 } }); // ceil((40 + 2) / 4)
  });

  it('is deterministic', async () => {
    const step: FakeStep = { kind: 'text', text: 'same answer every time' };
    // latencyMs is wall-clock time, so it may differ by 1 ms between runs.
    const stable = async () => JSON.stringify(await run(step)).replace(/"latencyMs":\d+/g, '"latencyMs":0');
    expect(await stable()).toBe(await stable());
  });
});
