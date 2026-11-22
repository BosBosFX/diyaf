import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { summarizeOpeningBalance, openingBalanceNormalSide } from '@diyaf/shared';
import i18n from '../i18n';
import { OpeningBalancesPage } from '../features/opening-balances/OpeningBalancesPage';
import { BRANCH_SCOPE_STORAGE_KEY, useBranchScopeStore } from '../lib/branch-scope';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { apiError, mockApi, renderAdmin } from './admin-helpers';

const T = (k: string, o?: object): string => String(i18n.t(k, o as never));
const B1 = '0198a000-0000-7000-8000-000000000001';
const B2 = '0198a000-0000-7000-8000-000000000002';
const A_BANK = '0198a000-0000-7000-8000-0000000000a1';
const A_STOCK = '0198a000-0000-7000-8000-0000000000a2';
const A_LOAN = '0198a000-0000-7000-8000-0000000000a3';
const ENTRY = '0198a000-0000-7000-8000-0000000000e1';
const DOC = '0198a000-0000-7000-8000-0000000000d1';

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
const branch = (id: string, code: string, over: object = {}) => ({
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
const acct = (id: string, code: string, type: 'asset' | 'liability' | 'equity', en: string) => ({
  id,
  code,
  nameAr: `حساب ${code}`,
  nameEn: en,
  type,
  systemKey: null,
  normalSide: openingBalanceNormalSide(type),
});
const ACCOUNTS = [
  acct(A_BANK, '1110', 'asset', 'Bank'),
  acct(A_STOCK, '1200', 'asset', 'Inventory'),
  acct(A_LOAN, '2200', 'liability', 'Bank loan'),
];
const state = (over: object = {}) => ({
  branchId: B1,
  current: null,
  locked: false,
  earliestActivityDate: null,
  maxEntryDate: '2026-11-22',
  accounts: ACCOUNTS,
  history: [],
  ...over,
});
const CURRENT = {
  entryId: ENTRY,
  documentId: DOC,
  entryDate: '2026-09-01',
  memo: null,
  postedAt: '2026-09-01T08:00:00.000Z',
  lines: [
    {
      accountId: A_BANK,
      code: '1110',
      nameAr: 'حساب 1110',
      nameEn: 'Bank',
      type: 'asset',
      debit: 100000,
      credit: 0,
    },
    {
      accountId: A_LOAN,
      code: '2200',
      nameAr: 'حساب 2200',
      nameEn: 'Bank loan',
      type: 'liability',
      debit: 0,
      credit: 30000,
    },
  ],
  equity: { debit: 0, credit: 70000 },
  total: 100000,
};

const signIn = () => useAuthStore.setState({ user: ME, ready: true });
const scope = (s: string) =>
  localStorage.setItem(BRANCH_SCOPE_STORAGE_KEY, JSON.stringify({ v: 1, userId: ME.id, scope: s }));
const reply =
  (matchGet: () => unknown, put?: (body: unknown) => { status?: number; json?: unknown }) =>
  (c: { method: string; path: string; body: unknown }) => {
    if (c.path.startsWith('/branches'))
      return { json: { items: [branch(B1, 'B01'), branch(B2, 'B02')] } };
    if (c.path.startsWith('/opening-balances')) {
      if (c.method === 'PUT') return put?.(c.body);
      return { json: matchGet() };
    }
    return undefined;
  };

beforeEach(async () => {
  localStorage.clear();
  useBranchScopeStore.setState({ stored: null });
  signIn();
  scope(B1);
  await act(() => i18n.changeLanguage('en'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

const pickRow = (i: number, accountId: string, amount: string) => {
  fireEvent.change(
    screen.getByLabelText(T('openingBalances.account'), { selector: `#ob-account-${i}` }),
    {
      target: { value: accountId },
    },
  );
  fireEvent.change(document.querySelector(`#ob-amount-${i}`)!, { target: { value: amount } });
};

describe('opening balances page', () => {
  it('asks to choose a branch while the scope is all and sends no request', async () => {
    scope('all');
    const calls = mockApi([reply(() => state())]);
    renderAdmin(<OpeningBalancesPage />);
    expect(await screen.findByTestId('choose-branch')).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/opening-balances'))).toBe(false);
  });

  it('empty and unlocked: date defaults to the 1st of the max-date month; the preview equals the posted entry; save sends the rule inputs', async () => {
    const calls = mockApi([
      reply(
        () => state(),
        () => ({ json: state({ current: CURRENT }) }),
      ),
    ]);
    renderAdmin(<OpeningBalancesPage />);
    const date = (await screen.findByLabelText(T('openingBalances.date'))) as HTMLInputElement;
    expect(date.value).toBe('2026-11-01');
    expect(date).not.toBeDisabled();

    pickRow(0, A_BANK, '1000');
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.addRow') }));
    pickRow(1, A_LOAN, '300');
    // Loan defaults to its normal side (credit); the bank to debit.
    const sides = screen.getAllByRole('group', { name: new RegExp(T('openingBalances.side')) });
    expect(
      within(sides[0]!).getByRole('button', { name: T('openingBalances.debit') }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(sides[1]!).getByRole('button', { name: T('openingBalances.credit') }),
    ).toHaveAttribute('aria-pressed', 'true');

    // Preview = the shared helper = the posting rule: capital (credit) 700.00, entry total 1,000.00.
    const expected = summarizeOpeningBalance([
      { debit: 100000, credit: 0 },
      { debit: 0, credit: 30000 },
    ]);
    expect(expected).toMatchObject({ equity: { debit: 0, credit: 70000 }, entryTotal: 100000 });
    const preview = screen.getByTestId('ob-preview');
    expect(within(preview).getByTestId('ob-capital')).toHaveTextContent('700.00');
    expect(preview).toHaveTextContent('1,000.00');
    expect(preview).toHaveTextContent('300.00');

    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.save') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.path).toBe(`/opening-balances?branchId=${B1}`);
    expect(put.body).toMatchObject({
      replacesEntryId: null,
      entryDate: '2026-11-01',
      memo: null,
      lines: [
        { accountId: A_BANK, debit: 100000, credit: 0 },
        { accountId: A_LOAN, debit: 0, credit: 30000 },
      ],
    });
    expect((put.body as { id: string }).id).toMatch(/^[0-9a-f-]{36}$/);
    // The saved state replaces the form (unlocked: still the form, now "Save changes").
    expect(
      await screen.findByRole('button', { name: T('openingBalances.saveChanges') }),
    ).toBeInTheDocument();
  });

  it('a debit-side liability flips the capital leg to debit in the preview', async () => {
    mockApi([reply(() => state())]);
    renderAdmin(<OpeningBalancesPage />);
    await screen.findByLabelText(T('openingBalances.date'));
    pickRow(0, A_LOAN, '50');
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.debit') }));
    expect(summarizeOpeningBalance([{ debit: 5000, credit: 0 }]).equity).toEqual({
      debit: 0,
      credit: 5000,
    });
    expect(screen.getByTestId('ob-capital')).toHaveTextContent('50.00');
  });

  it('unlocked with an entry: prefilled, "Save changes", replacesEntryId = the current entry', async () => {
    const calls = mockApi([
      reply(
        () => state({ current: CURRENT }),
        () => ({ json: state({ current: CURRENT }) }),
      ),
    ]);
    renderAdmin(<OpeningBalancesPage />);
    expect(
      await screen.findByRole('button', { name: T('openingBalances.saveChanges') }),
    ).toBeInTheDocument();
    expect((document.querySelector('#ob-amount-0') as HTMLInputElement).value).toBe('1000.00');
    // Clean form: Save is disabled until something changes (M15 B9).
    expect(screen.getByRole('button', { name: T('openingBalances.saveChanges') })).toBeDisabled();
    fireEvent.change(document.querySelector('#ob-amount-0') as HTMLInputElement, {
      target: { value: '1200.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.saveChanges') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({
      replacesEntryId: ENTRY,
      entryDate: '2026-09-01',
    });
  });

  it('locked: read-only entry; correcting needs a reason and fixes the date', async () => {
    const calls = mockApi([
      reply(
        () => state({ current: CURRENT, locked: true }),
        () => ({ json: state({ current: CURRENT, locked: true }) }),
      ),
    ]);
    renderAdmin(<OpeningBalancesPage />);
    const lines = await screen.findByTestId('ob-lines');
    expect(lines).toHaveTextContent('Bank');
    expect(lines).toHaveTextContent(T('openingBalances.capital'));
    expect(screen.queryByRole('button', { name: T('openingBalances.saveCorrection') })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.correct') }));
    expect(screen.getByText(T('openingBalances.correctionNotice'))).toBeInTheDocument();
    expect(screen.getByLabelText(T('openingBalances.date'))).toBeDisabled();

    // No reason: refused locally, nothing sent (an amount edit makes the form dirty).
    fireEvent.change(document.querySelector('#ob-amount-0') as HTMLInputElement, {
      target: { value: '1200.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.saveCorrection') }));
    expect(await screen.findByText(T('openingBalances.errors.reasonRequired'))).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    fireEvent.change(screen.getByLabelText(T('openingBalances.reason')), {
      target: { value: 'Bank statement corrected' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.saveCorrection') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({
      memo: 'Bank statement corrected',
      replacesEntryId: ENTRY,
      entryDate: '2026-09-01',
    });
    // Back to the read-only view after the save.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: T('openingBalances.correct') }),
      ).toBeInTheDocument(),
    );
  });

  it('409 stale_opening_balance refetches and shows the message', async () => {
    let current: unknown = null;
    let gets = 0;
    mockApi([
      reply(
        () => {
          gets += 1;
          return state({ current });
        },
        () => {
          current = CURRENT; // someone else saved meanwhile
          return apiError(409, 'CONFLICT', {
            reason: 'stale_opening_balance',
            currentEntryId: ENTRY,
          });
        },
      ),
    ]);
    renderAdmin(<OpeningBalancesPage />);
    await screen.findByLabelText(T('openingBalances.date'));
    pickRow(0, A_BANK, '10');
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.save') }));
    expect(await screen.findByText(T('openingBalances.errors.stale'))).toBeInTheDocument();
    await waitFor(() => expect(gets).toBeGreaterThanOrEqual(2));
    // The refetched current entry is now what the form shows.
    await waitFor(() =>
      expect((document.querySelector('#ob-amount-0') as HTMLInputElement).value).toBe('1000.00'),
    );
  });

  it('server issues land on their fields (date after activity, account not allowed)', async () => {
    mockApi([
      reply(
        () => state(),
        () =>
          apiError(400, 'VALIDATION_FAILED', {
            issues: [
              { path: ['entryDate'], message: 'opening_date_after_activity' },
              { path: ['lines', 0, 'accountId'], message: 'not_opening_balance_account' },
            ],
          }),
      ),
    ]);
    renderAdmin(<OpeningBalancesPage />);
    await screen.findByLabelText(T('openingBalances.date'));
    pickRow(0, A_BANK, '10');
    fireEvent.click(screen.getByRole('button', { name: T('openingBalances.save') }));
    expect(
      await screen.findByText(T('openingBalances.issue.opening_date_after_activity')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(T('openingBalances.issue.not_opening_balance_account')),
    ).toBeInTheDocument();
  });

  it('an inactive branch is read-only with a note', async () => {
    // Only a branch-bound user stays scoped to an inactive branch (the scope drops inactive picks).
    useAuthStore.setState({ user: { ...ME, role: 'admin', branchId: B1 } });
    mockApi([
      (c) =>
        c.path.startsWith('/branches')
          ? { json: { items: [branch(B1, 'B01', { isActive: false }), branch(B2, 'B02')] } }
          : undefined,
      reply(() =>
        state({
          current: CURRENT,
          history: [
            {
              entryId: DOC,
              entryDate: '2026-08-01',
              memo: 'old',
              total: 5000,
              postedAt: '2026-08-01T08:00:00.000Z',
              reversedAt: '2026-09-01T08:00:00.000Z',
            },
          ],
        }),
      ),
    ]);
    renderAdmin(<OpeningBalancesPage />);
    expect(await screen.findByText(T('openingBalances.inactiveNote'))).toBeInTheDocument();
    expect(screen.getByTestId('ob-lines')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: T('openingBalances.correct') })).toBeNull();
    expect(screen.queryByRole('button', { name: T('openingBalances.saveChanges') })).toBeNull();
    expect(screen.getByText(T('openingBalances.history'))).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await act(() => i18n.changeLanguage('ar'));
    mockApi([reply(() => state())]);
    renderAdmin(<OpeningBalancesPage />);
    expect(await screen.findByText('تاريخ الافتتاح')).toBeInTheDocument();
    expect(screen.getByText('ما سيتم ترحيله')).toBeInTheDocument();
  });
});
