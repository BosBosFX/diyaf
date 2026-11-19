import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Handler = (call: Call) => { status?: number; json?: unknown } | undefined;

/** Stubs global fetch. Handlers are matched in order; the first non-undefined reply wins. */
export function mockApi(handlers: Handler[]) {
  const calls: Call[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace('/api/v1', '') + url.search,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : init?.body,
    };
    calls.push(call);
    for (const h of handlers) {
      const r = h(call);
      if (r) {
        const status = r.status ?? 200;
        return Promise.resolve(
          status === 204
            ? new Response(null, { status })
            : new Response(JSON.stringify(r.json ?? {}), {
                status,
                headers: { 'Content-Type': 'application/json' },
              }),
        );
      }
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

export function renderAdmin(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>{ui}</MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

export const apiError = (status: number, code: string, details?: unknown) => ({
  status,
  json: { error: { code, message: code, details, requestId: 'r1' } },
});
