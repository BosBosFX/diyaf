import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AiProviderDto } from '@diyaf/shared';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { InsightCard } from '../features/dashboard/InsightCard';
import { AiKeyDialog } from '../features/platform/AiKeyDialog';
import { platformAiKeys } from '../features/platform/ai-api';
import { useAuthStore } from '../stores/auth-store';
import { usePlatformAuthStore } from '../stores/platform-auth-store';
import { mockApi } from './admin-helpers';

const quota = { state: 'ok', usedBp: 0, resetsOn: '2026-12-01' };
const status = (over: object = {}) => ({
  enabled: true, unavailableReason: null, insightEnabled: true, quota, tools: ['get_sales_summary'], ...over,
});
const ready = {
  state: 'ready', businessDate: '2026-11-23', subjectDate: '2026-11-22', branchId: null, branch: null,
  generatedAt: '2026-11-23T05:00:00Z',
  ar: { title: 'مبيعات أمس أعلى من المعتاد', body: 'نص عربي' },
  en: { title: 'Yesterday beat normal', body: 'English body' },
  highlights: [
    { kind: 'day_vs_normal', direction: 'up', changeBp: 1250, amount: null, count: null, hour: null, item: null },
    { kind: 'top_item', direction: 'flat', changeBp: null, amount: 5000, count: 12, hour: null, item: { nameAr: 'برجر', nameEn: 'Burger' } },
  ],
};

function renderCard(insight: object | null) {
  mockApi([
    (c) => (c.path.startsWith('/ai/status') ? { json: status() } : undefined),
    (c) => (c.path.startsWith('/ai/insight') ? { json: insight ?? {} } : undefined),
    (c) => (c.path.startsWith('/branches') ? { json: { items: [] } } : undefined),
  ]);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <InsightCard scope={{ kind: 'all' }} />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

describe('InsightCard states', () => {
  beforeEach(() => {
    void i18n.changeLanguage('ar');
    useAuthStore.setState({ accessToken: 't', user: { id: 'u1', role: 'owner', amr: 'pwd', branchId: null } as never });
  });

  it('ready: shows the UI-language text, highlights and the ask button', async () => {
    renderCard(ready);
    expect(await screen.findByText('مبيعات أمس أعلى من المعتاد')).toBeTruthy();
    const chips = screen.getAllByTestId('insight-highlight');
    expect(chips).toHaveLength(2);
    expect(chips[0]!.textContent).toContain('+12.5%');
    expect(chips[1]!.textContent).toContain('برجر');
    expect(screen.getByTestId('insight-ask')).toBeTruthy();
  });

  it('pending shows a skeleton', async () => {
    renderCard({ state: 'pending', retryAfterMs: 3000 });
    expect(await screen.findByTestId('insight-skeleton')).toBeTruthy();
  });

  it('no_data shows one muted line', async () => {
    renderCard({ state: 'no_data' });
    expect((await screen.findByTestId('insight-muted')).textContent).toBe(i18n.t('insight.noData'));
  });

  it('disabled and non-quota unavailable render nothing', async () => {
    const a = renderCard({ state: 'disabled' });
    await waitFor(() => expect(a.container.querySelector('[data-testid]')).toBeNull());
    a.unmount();
    const b = renderCard({ state: 'unavailable', reason: 'provider_error', retryAfterMs: 1000 });
    await new Promise((r) => setTimeout(r, 50));
    expect(b.container.querySelector('[data-testid]')).toBeNull();
  });

  it('quota unavailable shows when insights resume', async () => {
    renderCard({ state: 'unavailable', reason: 'quota', retryAfterMs: null });
    expect((await screen.findByTestId('insight-muted')).textContent).toContain('2026-12-01');
  });
});

describe('provider key dialog never retains the key', () => {
  const provider: AiProviderDto = {
    id: '0198a000-0000-7000-8000-0000000000a1', slug: 'openai', name: 'OpenAI', adapter: 'openai', baseUrl: null,
    isEnabled: true, needsKey: true,
    key: { set: true, last4: 'abcd', fingerprint: '1a2b3c4d5e6f', setAt: '2026-11-23T10:00:00Z', masterKeyAvailable: true },
    health: { lastSuccessAt: null, lastErrorAt: null, lastErrorKind: null },
    models: [], version: 2, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z',
  };
  const SECRET = 'sk-test-SECRET-1234567890';

  it('password-type, never pre-filled, cleared after submit and on reopen, not in any cache', async () => {
    usePlatformAuthStore.setState({ accessToken: 'p', admin: { id: 'a', email: 'x@y.z', name: 'x', deployEnv: 'demo' } as never, ready: true });
    const calls = mockApi([(c) => (c.method === 'PUT' ? { json: provider } : undefined)]);
    const client = new QueryClient();
    client.setQueryData(platformAiKeys.config, { providers: [provider] });
    const onClose = vi.fn();
    const ui = (p: AiProviderDto | null) => (
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <AiKeyDialog provider={p} onClose={onClose} />
        </I18nextProvider>
      </QueryClientProvider>
    );
    const r = render(ui(provider));
    const input = document.getElementById('ai-key-input') as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(input.value).toBe('');
    expect(input.autocomplete).not.toBe('on');
    fireEvent.change(input, { target: { value: SECRET } });
    fireEvent.click(screen.getByTestId('ai-key-save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ apiKey: SECRET });
    expect(input.value).toBe('');
    // Closed then reopened: a fresh, empty form.
    r.rerender(ui(null));
    r.rerender(ui(provider));
    expect((document.getElementById('ai-key-input') as HTMLInputElement).value).toBe('');
    // Nothing in the query or mutation cache carries the key.
    const dump = JSON.stringify([client.getQueryCache().getAll().map((q) => q.state), client.getMutationCache().getAll()]);
    expect(dump).not.toContain(SECRET);
  });
});
