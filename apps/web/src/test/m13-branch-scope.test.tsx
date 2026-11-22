import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import i18n from '../i18n';
import { BranchSwitcher } from '../components/layout/BranchSwitcher';
import {
  BRANCH_SCOPE_STORAGE_KEY,
  listBranchParam,
  readStoredScope,
  resolveBranchScope,
  scopeKey,
  setBranchScope,
  singleBranchParam,
  useBranchScope,
  useBranchScopeStore,
} from '../lib/branch-scope';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockApi } from './admin-helpers';
import { mockBreakpoint } from './utils/viewport';

const B1 = '0198a000-0000-7000-8000-000000000001';
const B2 = '0198a000-0000-7000-8000-000000000002';
const row = (id: string, code: string, over: object = {}) => ({
  id,
  code,
  nameAr: `فرع ${code}`,
  nameEn: `Branch ${code}`,
  street: null,
  buildingNo: null,
  district: null,
  city: null,
  postalCode: null,
  additionalNo: null,
  phone: null,
  isActive: true,
  version: 1,
  ...over,
});
const ME: Me = {
  id: 'u-owner',
  tenantId: 't1',
  branchId: null,
  role: 'owner',
  nameAr: 'م',
  nameEn: 'O',
  email: null,
  deviceId: null,
  amr: 'pwd',
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
};
const signIn = (over: Partial<Me> = {}) =>
  useAuthStore.setState({ user: { ...ME, ...over }, ready: true });
const branches = (items: unknown[]) => (c: { method: string; path: string }) =>
  c.method === 'GET' && c.path.startsWith('/branches') ? { json: { items } } : undefined;

function renderSwitcher() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <BranchSwitcher />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  localStorage.clear();
  useBranchScopeStore.setState({ stored: null });
  await act(() => i18n.changeLanguage('ar'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('branch scope: pure resolution', () => {
  const list = [
    { id: B1, isActive: true },
    { id: B2, isActive: false },
    { id: 'b3', isActive: true },
  ];
  it('defaults to all and reads the stored branch for the same user only', () => {
    expect(resolveBranchScope(ME, null, list)).toEqual({ kind: 'all' });
    expect(resolveBranchScope(ME, { userId: ME.id, scope: B1 }, list)).toEqual({
      kind: 'branch',
      branchId: B1,
    });
    expect(resolveBranchScope(ME, { userId: 'someone-else', scope: B1 }, list)).toEqual({
      kind: 'all',
    });
  });
  it('an id that is not an ACTIVE live branch falls back to all', () => {
    expect(resolveBranchScope(ME, { userId: ME.id, scope: B2 }, list)).toEqual({ kind: 'all' });
    expect(resolveBranchScope(ME, { userId: ME.id, scope: 'gone' }, list)).toEqual({ kind: 'all' });
  });
  it('a tenant with exactly one active branch behaves as that branch', () => {
    const one = [
      { id: B1, isActive: true },
      { id: B2, isActive: false },
    ];
    expect(resolveBranchScope(ME, null, one)).toEqual({ kind: 'branch', branchId: B1 });
    expect(resolveBranchScope(ME, { userId: ME.id, scope: B2 }, one)).toEqual({
      kind: 'branch',
      branchId: B1,
    });
  });
  it('a branch-bound user is locked whatever is stored', () => {
    expect(
      resolveBranchScope({ id: 'u', branchId: B2 }, { userId: 'u', scope: 'all' }, list),
    ).toEqual({ kind: 'locked', branchId: B2 });
  });
  it('query helpers', () => {
    expect(listBranchParam({ kind: 'all' })).toBeUndefined();
    expect(listBranchParam({ kind: 'branch', branchId: B1 })).toBe(B1);
    expect(listBranchParam({ kind: 'locked', branchId: B1 })).toBeUndefined();
    expect(singleBranchParam({ kind: 'all' })).toBeNull();
    expect(singleBranchParam({ kind: 'locked', branchId: B1 })).toBe(B1);
    expect(scopeKey({ kind: 'all' })).toBe('all');
    expect(scopeKey({ kind: 'branch', branchId: B1 })).toBe(B1);
  });
});

describe('branch scope: persistence per user', () => {
  it('writes { v: 1, userId, scope } and survives a bad / foreign / old value', () => {
    signIn();
    setBranchScope(B1);
    expect(JSON.parse(localStorage.getItem(BRANCH_SCOPE_STORAGE_KEY)!)).toEqual({
      v: 1,
      userId: ME.id,
      scope: B1,
    });
    expect(readStoredScope(ME.id)).toEqual({ userId: ME.id, scope: B1 });
    expect(readStoredScope('other')).toBeNull();
    localStorage.setItem(
      BRANCH_SCOPE_STORAGE_KEY,
      JSON.stringify({ v: 2, userId: ME.id, scope: B1 }),
    );
    expect(readStoredScope(ME.id)).toBeNull();
    localStorage.setItem(BRANCH_SCOPE_STORAGE_KEY, '{nope');
    expect(readStoredScope(ME.id)).toBeNull();
  });

  it('a branch-bound user cannot change the scope', () => {
    signIn({ branchId: B2 });
    setBranchScope(B1);
    expect(localStorage.getItem(BRANCH_SCOPE_STORAGE_KEY)).toBeNull();
  });

  it('useBranchScope rewrites an invalid stored id to all', async () => {
    signIn();
    localStorage.setItem(
      BRANCH_SCOPE_STORAGE_KEY,
      JSON.stringify({ v: 1, userId: ME.id, scope: 'deleted-branch' }),
    );
    mockApi([branches([row(B1, 'B01'), row(B2, 'B02')])]);
    let seen: ReturnType<typeof useBranchScope> | null = null;
    function Probe() {
      seen = useBranchScope();
      return null;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(readStoredScope(ME.id)?.scope).toBe('all'));
    expect(seen).toEqual({ kind: 'all' });
  });
});

describe('branch switcher', () => {
  it('is hidden with a single branch', async () => {
    signIn();
    const calls = mockApi([branches([row(B1, 'B01')])]);
    renderSwitcher();
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await act(async () => {});
    expect(screen.queryByTestId('branch-switcher')).toBeNull();
    expect(screen.queryByTestId('branch-chip')).toBeNull();
  });

  it('ignores inactive branches when counting', async () => {
    signIn();
    mockApi([branches([row(B1, 'B01'), row(B2, 'B02', { isActive: false })])]);
    renderSwitcher();
    await act(async () => {});
    expect(screen.queryByTestId('branch-switcher')).toBeNull();
  });

  it('lets the owner pick all / a branch with 2+ active branches and remembers it', async () => {
    signIn();
    mockApi([branches([row(B1, 'B01'), row(B2, 'B02')])]);
    renderSwitcher();
    const trigger = await screen.findByTestId('branch-switcher');
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');
    const opts = within(list).getAllByRole('option');
    expect(opts.map((o) => o.textContent)).toEqual([
      i18n.t('branchScope.all'),
      'فرع B01',
      'فرع B02',
    ]);
    expect(opts[0]).toHaveAttribute('aria-selected', 'true');
    expect(opts[0]).toHaveFocus();
    fireEvent.keyDown(opts[0]!, { key: 'ArrowDown' });
    fireEvent.keyDown(opts[1]!, { key: 'ArrowDown' });
    expect(opts[2]).toHaveFocus();
    fireEvent.keyDown(opts[2]!, { key: 'Enter' });
    await waitFor(() => expect(readStoredScope(ME.id)?.scope).toBe(B2));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByTestId('branch-switcher')).toHaveFocus();
    expect(screen.getByTestId('branch-switcher')).toHaveTextContent('فرع B02');
  });

  it('Escape closes the list and restores focus; typeahead and outside click work', async () => {
    signIn();
    mockApi([branches([row(B1, 'B01', { city: 'الرياض' }), row(B2, 'B02')])]);
    renderSwitcher();
    const trigger = await screen.findByTestId('branch-switcher');
    fireEvent.click(trigger);
    const opts = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(opts[1]).toHaveTextContent('الرياض');
    fireEvent.keyDown(opts[0]!, { key: 'End' });
    expect(opts[2]).toHaveFocus();
    fireEvent.keyDown(opts[2]!, { key: 'ف' });
    expect(opts[1]).toHaveFocus();
    fireEvent.keyDown(opts[1]!, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getAllByRole('option')[0]!, { key: 'Tab' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows a read-only chip (no switcher) for a branch-bound user', async () => {
    signIn({ branchId: B2, role: 'admin' });
    mockApi([branches([row(B2, 'B02')])]);
    renderSwitcher();
    expect(await screen.findByTestId('branch-chip')).toHaveTextContent('فرع B02');
    expect(screen.queryByTestId('branch-switcher')).toBeNull();
  });

  it('is a chip + sheet on phones', async () => {
    const restore = mockBreakpoint('phone');
    try {
      signIn();
      mockApi([branches([row(B1, 'B01'), row(B2, 'B02')])]);
      renderSwitcher();
      fireEvent.click(await screen.findByTestId('branch-switcher'));
      fireEvent.click(await screen.findByRole('radio', { name: 'فرع B01' }));
      await waitFor(() => expect(readStoredScope(ME.id)?.scope).toBe(B1));
    } finally {
      restore();
    }
  });
});
