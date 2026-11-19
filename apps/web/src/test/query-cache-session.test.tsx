import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { queryClient } from '../lib/query-client';
import { useReportsMeta } from '../features/reports/data';
import { logout } from '../lib/session';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockApi } from './admin-helpers';

const me = (id: string, role: Me['role']): Me => ({
  id,
  tenantId: 't1',
  branchId: null,
  role,
  nameAr: 'م',
  nameEn: 'U',
  email: null,
  deviceId: null,
  amr: 'pwd',
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
});
const B = (n: number) => ({
  id: `0190a000-0000-7000-8000-00000000000${n}`,
  code: `B${n}`,
  nameAr: 'ف',
  nameEn: 'b',
});
const metaOf = (n: number) => ({
  branches: Array.from({ length: n }, (_, i) => B(i + 1)),
  canSelectAll: n > 1,
  lockedBranchId: null,
  today: '2026-11-19',
  timezone: 'Asia/Riyadh',
});

function Probe() {
  const q = useReportsMeta();
  return <div data-testid="n">{q.data ? q.data.branches.length : 'none'}</div>;
}

describe('query cache vs session changes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.setState({ user: null, accessToken: null });
  });

  it('drops owner data on logout and refetches for the next user', async () => {
    let served = 3;
    const calls = mockApi([
      (c) => (c.path.startsWith('/reports/meta') ? { json: metaOf(served) } : undefined),
      (c) => (c.path.startsWith('/auth/logout') ? { status: 204 } : undefined),
    ]);
    act(() => useAuthStore.getState().setSession('tok', me('u-owner', 'owner')));
    const view = render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <Probe />
        </I18nextProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('n').textContent).toBe('3'));
    // a token refresh for the same user keeps the cache
    act(() => useAuthStore.getState().setSession('tok2', me('u-owner', 'owner')));
    expect(queryClient.getQueryData(['reports', 'meta'])).toBeDefined();

    view.unmount();
    await act(() => logout());
    expect(queryClient.getQueryData(['reports', 'meta'])).toBeUndefined();

    served = 1;
    act(() => useAuthStore.getState().setSession('tok3', me('u-manager', 'manager')));
    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <Probe />
        </I18nextProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('n').textContent).toBe('none');
    await waitFor(() => expect(screen.getByTestId('n').textContent).toBe('1'));
    expect(calls.filter((c) => c.path.startsWith('/reports/meta'))).toHaveLength(2);
  });

  it('also clears when a different user replaces the session without a logout', async () => {
    mockApi([(c) => (c.path.startsWith('/reports/meta') ? { json: metaOf(2) } : undefined)]);
    act(() => useAuthStore.getState().setSession('t', me('a', 'owner')));
    queryClient.setQueryData(['reports', 'meta'], metaOf(2));
    act(() => useAuthStore.getState().setSession('t', me('b', 'admin')));
    expect(queryClient.getQueryData(['reports', 'meta'])).toBeUndefined();
  });
});
