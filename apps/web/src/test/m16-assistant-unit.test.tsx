import { act, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AiChart, AiStreamEvent } from '@diyaf/shared';
import i18n from '../i18n';
import { ApiError } from '../lib/api-client';
import { assistantErrorMessage, errorMessage, isRetryableAiError } from '../lib/errors';
import { AiChartView, chartPointLabel, chartX } from '../features/assistant/AiChartView';
import { readAskStream } from '../features/assistant/ask-stream';
import { AnswerText, parseAnswer } from '../features/assistant/render-text';
import { buildHistory, useAssistantStore, type AssistantMessage } from '../features/assistant/store';
import { useAuthStore } from '../stores/auth-store';
import { mockApi } from './admin-helpers';

const ID = '0198a000-0000-7000-8000-000000000001';
const T = (k: string, o?: object): string => String(i18n.t(k, o as never));
const quota = { state: 'ok', usedBp: 100, resetsOn: '2026-12-01' };

const sse = (events: object[]) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

function streamOf(chunks: string[]): Response {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    }),
  );
}

describe('ask-stream parser', () => {
  const meta = { type: 'meta', askId: ID, branchId: null, branch: null, quota };
  const done = { type: 'done', askId: ID, finishReason: 'stop', toolsUsed: [], followUps: [], quota };

  it('parses events split across chunks and stops at done', async () => {
    const text = sse([meta, { type: 'delta', text: 'مرحبا' }, done]);
    const got: AiStreamEvent[] = [];
    const end = await readAskStream(
      streamOf([text.slice(0, 20), text.slice(20, 90), text.slice(90)]),
      (e) => got.push(e),
    );
    expect(end).toBe('finished');
    expect(got.map((e) => e.type)).toEqual(['meta', 'delta', 'done']);
  });

  it('a stream that ends without a terminal event is incomplete', async () => {
    const end = await readAskStream(streamOf([sse([meta, { type: 'delta', text: 'x' }])]), () => {});
    expect(end).toBe('incomplete');
  });

  it('an invalid event makes the stream incomplete and is not delivered', async () => {
    const got: string[] = [];
    const end = await readAskStream(
      streamOf([sse([meta, { type: 'delta' }, { type: 'delta', text: 'late' }])]),
      (e) => got.push(e.type),
    );
    expect(end).toBe('incomplete');
    expect(got).toEqual(['meta']);
  });

  it('a terminal error event finishes the stream', async () => {
    const err = {
      type: 'error',
      error: { code: 'AI_PROVIDER_ERROR', message: 'x', requestId: 'r', details: { kind: 'timeout', retryable: true } },
    };
    const got: string[] = [];
    expect(await readAskStream(streamOf([sse([err])]), (e) => got.push(e.type))).toBe('finished');
    expect(got).toEqual(['error']);
  });
});

describe('assistant store', () => {
  beforeEach(() => {
    useAssistantStore.getState().reset();
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', role: 'owner', amr: 'pwd' } as never });
  });

  it('streams deltas, charts and done into one reply', async () => {
    const chart = {
      id: 'c1', kind: 'bar', tool: 'get_sales_summary', metric: 'net_sales', unit: 'halalas',
      labelType: 'date', period: { from: '2026-11-01', to: '2026-11-02' }, branch: null,
      points: [{ key: '2026-11-01', labelAr: null, labelEn: null, value: 100 }],
    };
    const body = sse([
      { type: 'meta', askId: ID, branchId: null, branch: null, quota },
      { type: 'status', phase: 'tool', tool: 'get_sales_summary' },
      { type: 'delta', text: 'ال' },
      { type: 'delta', text: 'مبيعات' },
      { type: 'chart', chart },
      { type: 'done', askId: ID, finishReason: 'stop', toolsUsed: ['get_sales_summary'], followUps: ['busiest_hours'], quota },
    ]);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(streamOf([body]))));
    useAssistantStore.getState().ask('كم المبيعات؟', { branchId: null, locale: 'ar' });
    await vi.waitFor(() => expect(useAssistantStore.getState().busy).toBe(false));
    const [u, r] = useAssistantStore.getState().messages;
    expect(u).toMatchObject({ kind: 'user', text: 'كم المبيعات؟' });
    expect(r).toMatchObject({ kind: 'assistant', state: 'done', text: 'المبيعات', followUps: ['busiest_hours'] });
    expect(r && r.kind === 'assistant' && r.charts).toHaveLength(1);
  });

  it('a pre-stream envelope error becomes an error reply with the retry flag', async () => {
    mockApi([
      () => ({
        status: 502,
        json: { error: { code: 'AI_PROVIDER_ERROR', message: 'm', requestId: 'r', details: { kind: 'unavailable', retryable: true } } },
      }),
    ]);
    useAssistantStore.getState().ask('q', { branchId: null, locale: 'en' });
    await vi.waitFor(() => expect(useAssistantStore.getState().busy).toBe(false));
    const r = useAssistantStore.getState().messages[1];
    expect(r).toMatchObject({ state: 'error' });
    expect(r && r.kind === 'assistant' && isRetryableAiError(r.error)).toBe(true);
  });

  it('a user change drops the conversation', () => {
    useAssistantStore.setState({
      messages: [{ kind: 'user', id: 'a', text: 'hi' }],
      open: true,
    });
    act(() => useAuthStore.setState({ user: { id: 'u2', role: 'owner', amr: 'pwd' } as never }));
    expect(useAssistantStore.getState().messages).toEqual([]);
    expect(useAssistantStore.getState().open).toBe(false);
  });

  it('a scope change adds a divider and history restarts after it', () => {
    const s = useAssistantStore.getState();
    s.bindScope('all', null);
    useAssistantStore.setState({
      messages: [
        { kind: 'user', id: '1', text: 'q1' },
        { kind: 'assistant', id: '2', question: 'q1', text: 'a1', charts: [], state: 'done', phase: null, error: null, followUps: [], chip: null },
      ],
    });
    s.bindScope('b1', { nameAr: 'جدة', nameEn: 'Jeddah' });
    const m = useAssistantStore.getState().messages;
    expect(m[2]).toMatchObject({ kind: 'divider' });
    expect(buildHistory(m)).toEqual([]);
  });

  it('history keeps the last 12 finished messages as plain text', () => {
    const msgs: AssistantMessage[] = Array.from({ length: 10 }, (_, i) => [
      { kind: 'user' as const, id: `u${i}`, text: `q${i}` },
      { kind: 'assistant' as const, id: `a${i}`, question: '', text: `a${i}`, charts: [], state: 'done' as const, phase: null, error: null, followUps: [], chip: null },
    ]).flat();
    msgs.push({ kind: 'assistant', id: 'x', question: '', text: 'partial', charts: [], state: 'error', phase: null, error: null, followUps: [], chip: null });
    const h = buildHistory(msgs);
    expect(h).toHaveLength(12);
    expect(h.at(-1)).toEqual({ role: 'assistant', text: 'a9' });
  });
});

describe('askedSuggestions (#194)', () => {
  const ctx = { branchId: null, locale: 'en' as const };
  const bodies = () => {
    const f = vi.fn((_u: string, _i: RequestInit) => Promise.resolve(streamOf([''])));
    vi.stubGlobal('fetch', f);
    return () => f.mock.calls.map((c) => JSON.parse(String(c[1].body)));
  };
  beforeEach(() => {
    useAssistantStore.getState().reset();
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', role: 'owner', amr: 'pwd' } as never });
  });

  it('sends chip keys incl. the current one, none for typed, resets on divider and new chat', async () => {
    const sent = bodies();
    const s = useAssistantStore.getState();
    s.ask('typed', ctx);
    await vi.waitFor(() => expect(useAssistantStore.getState().busy).toBe(false));
    s.ask('chip', ctx, 'busiest_hours');
    await vi.waitFor(() => expect(useAssistantStore.getState().busy).toBe(false));
    s.ask('typed2', ctx);
    await vi.waitFor(() => expect(useAssistantStore.getState().busy).toBe(false));
    expect(sent().map((b) => b.askedSuggestions)).toEqual([[], ['busiest_hours'], ['busiest_hours']]);
    s.bindScope('all', null);
    s.bindScope('b1', { nameAr: 'ج', nameEn: 'J' });
    expect(useAssistantStore.getState().asked).toEqual([]);
    s.ask('c', ctx, 'best_items_week');
    await vi.waitFor(() => expect(useAssistantStore.getState().busy).toBe(false));
    expect(useAssistantStore.getState().asked).toEqual(['best_items_week']);
    s.newChat();
    expect(useAssistantStore.getState().asked).toEqual([]);
  });
});

describe('chart view', () => {
  const chart = (over: Partial<AiChart> = {}): AiChart => ({
    id: 'c', kind: 'bar', tool: 'get_sales_summary', metric: 'net_sales', unit: 'halalas',
    labelType: 'date', period: { from: '2026-11-01', to: '2026-11-03' }, branch: null,
    points: [1, 2, 3].map((d) => ({ key: `2026-11-0${d}`, labelAr: null, labelEn: null, value: d * 1000 })),
    ...over,
  });
  const wrap = (c: AiChart) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nextProvider i18n={i18n}>
          <AiChartView chart={c} />
        </I18nextProvider>
      </QueryClientProvider>,
    );

  it('draws one bar per point, a polyline for line charts, rows for text charts', () => {
    const a = wrap(chart());
    expect(a.getAllByTestId('ai-bar')).toHaveLength(3);
    a.unmount();
    const b = wrap(chart({ kind: 'line' }));
    expect(b.getByTestId('ai-line')).toBeTruthy();
    b.unmount();
    wrap(
      chart({
        labelType: 'text',
        points: [{ key: 'k', labelAr: 'برجر', labelEn: 'Burger', value: 5 }],
        unit: 'count',
      }),
    );
    expect(screen.getByTestId('ai-chart-rows').textContent).toContain('برجر');
  });

  it('mirrors the time axis in RTL so the oldest point is at the inline start', () => {
    expect(chartX(0, 3, false)).toBeLessThan(chartX(2, 3, false));
    expect(chartX(0, 3, true)).toBeGreaterThan(chartX(2, 3, true));
  });

  it('labels per labelType', () => {
    const p = (key: string) => ({ key, labelAr: null, labelEn: null, value: 1 });
    expect(chartPointLabel(p('14'), 'hour', 'en')).toBe('14:00');
    expect(chartPointLabel(p('0'), 'weekday', 'en')).toBe('Sun');
    expect(chartPointLabel({ key: 'x', labelAr: 'أ', labelEn: 'A', value: 1 }, 'text', 'en')).toBe('A');
  });
});

describe('answer renderer', () => {
  it('interprets only bold, bullets and line breaks, as text nodes', () => {
    expect(parseAnswer('a\nb\n\n- x\n- y')).toEqual([
      { type: 'p', lines: ['a', 'b'] },
      { type: 'ul', items: ['x', 'y'] },
    ]);
    const { container } = render(<AnswerText text={'**5** <img src=x onerror=alert(1)>'} />);
    expect(container.querySelector('strong')?.textContent).toBe('5');
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img');
  });
});

describe('AI error mapping', () => {
  const e = (code: string, details?: unknown) => new ApiError(400, code as never, 'm', 'r', details);
  it('maps every AI code to a sentence', () => {
    expect(errorMessage(i18n.t, e('AI_DISABLED'))).toBe(T('assistant.errors.disabled'));
    expect(errorMessage(i18n.t, e('AI_NOT_CONFIGURED', { reason: 'no_key' }))).toBe(T('assistant.errors.notConfigured'));
    expect(errorMessage(i18n.t, e('AI_NOT_CONFIGURED', { reason: 'master_key_missing' }))).toBe(T('platform.ai.errors.master_key_missing'));
    expect(errorMessage(i18n.t, e('AI_QUOTA_REACHED', { resetsOn: '2026-12-01' }))).toContain('2026-12-01');
    expect(errorMessage(i18n.t, e('AI_PROVIDER_ERROR', { kind: 'timeout', retryable: true }))).toBe(T('assistant.errors.timeout'));
    expect(errorMessage(i18n.t, e('AI_PROVIDER_ERROR', { kind: 'refusal', retryable: false }))).toBe(T('assistant.errors.refusal'));
    expect(errorMessage(i18n.t, e('AI_PROVIDER_ERROR', { kind: 'unavailable', retryable: true }))).toBe(T('assistant.errors.providerRetry'));
    expect(errorMessage(i18n.t, e('AI_PROVIDER_ERROR', { kind: 'failed', retryable: false }))).toBe(T('assistant.errors.provider'));
    expect(errorMessage(i18n.t, e('RATE_LIMITED', { reason: 'ai_busy' }))).toBe(T('assistant.errors.busy'));
    expect(errorMessage(i18n.t, e('RATE_LIMITED', { reason: 'ai_rate_limit', retryAfterS: 9 }))).toContain('9');
    expect(assistantErrorMessage(i18n.t, e('NETWORK'))).toBe(T('assistant.errors.network'));
  });
  it('retry only where asking again may work', () => {
    expect(isRetryableAiError(e('AI_QUOTA_REACHED'))).toBe(false);
    expect(isRetryableAiError(e('NETWORK'))).toBe(true);
    expect(isRetryableAiError(e('AI_PROVIDER_ERROR', { kind: 'timeout', retryable: true }))).toBe(true);
  });
});
