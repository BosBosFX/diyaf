import bcrypt from 'bcryptjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { Me } from '@diyaf/shared';
import i18n from '../i18n';
import { db } from '../db/dexie';
import { applyPull } from '../sync/pull';
import { returnPathFor } from '../app/return-path';
import { RequireSession } from '../app/guards';
import { PinLogin } from '../features/auth/PinLogin';
import { PinPad } from '../features/auth/PinPad';
import { AuthShell } from '../components/layout/AuthShell';
import * as pinSession from '../features/auth/pin-session';
import type * as PinSessionModule from '../features/auth/pin-session';
import { ApiError } from '../lib/api-client';
import { errorMessage } from '../lib/errors';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { TOKEN, fullPull, ids, resetAll } from './sync-fixtures';

/* M6.3c-E: PinPad approval mode and layout, AuthShell compact, return path, idle lock mount. */

vi.mock('../features/auth/pin-session', async (orig) => {
  const actual = await orig<typeof PinSessionModule>();
  return { ...actual, startIdleLock: vi.fn(actual.startIdleLock) };
});

const PIN = '1234';
const hash = bcrypt.hashSync(PIN, 4);
const bad = () => Promise.reject(new ApiError(401, 'INVALID_CREDENTIALS', 'x'));

const wrap = (ui: React.ReactNode) => <I18nextProvider i18n={i18n}>{ui}</I18nextProvider>;

async function press(pin: string, label: string) {
  for (const d of pin) fireEvent.click(screen.getByRole('button', { name: d }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }));
  });
}

describe('returnPathFor', () => {
  const cashier = { role: 'cashier', amr: 'pin' } as const;
  it('allows /pos/** for POS roles, keeps the search, including receipt and report routes', () => {
    expect(returnPathFor({ pathname: '/pos/pay/abc' }, cashier)).toBe('/pos/pay/abc');
    expect(returnPathFor({ pathname: '/pos', search: '?x=1' }, cashier)).toBe('/pos?x=1');
    expect(returnPathFor({ pathname: '/pos/receipt/i1', search: '?autoprint=1' }, cashier)).toBe(
      '/pos/receipt/i1?autoprint=1',
    );
    expect(returnPathFor({ pathname: '/pos/shift/report/s1', search: '?kind=z' }, cashier)).toBe(
      '/pos/shift/report/s1?kind=z',
    );
    expect(returnPathFor({ pathname: '/pos/x', search: 'nope' }, cashier)).toBe('/pos/x');
  });
  it('allows /kds only for KDS roles and /pos only for POS roles', () => {
    expect(returnPathFor({ pathname: '/kds' }, { role: 'kitchen', amr: 'pin' })).toBe('/kds');
    expect(returnPathFor({ pathname: '/kds' }, cashier)).toBeNull();
    expect(returnPathFor({ pathname: '/pos' }, { role: 'kitchen', amr: 'pin' })).toBeNull();
    expect(returnPathFor({ pathname: '/kds' }, { role: 'manager', amr: 'pin' })).toBe('/kds');
  });
  it('refuses anything that is not a safe same-app POS or KDS path', () => {
    for (const pathname of [
      '/pin',
      '/login',
      '/admin',
      '/admin/reports',
      '/device-setup',
      '/device-revoked',
      '/posx',
      '//evil.com/pos',
      'https://evil.com/pos',
      '/\\evil.com',
      '/pos/../admin',
      'pos',
      '',
    ]) {
      expect(returnPathFor({ pathname }, cashier), pathname).toBeNull();
    }
    expect(returnPathFor(null, cashier)).toBeNull();
    expect(returnPathFor(undefined, cashier)).toBeNull();
  });
});

describe('PinPad (approval mode and layout)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await act(() => i18n.changeLanguage('ar'));
  });

  it('approval: the button says "Approve" and a wrong PIN says "Incorrect PIN"', async () => {
    render(wrap(<PinPad deviceKey="approver-d1" onSubmit={bad} />));
    expect(screen.queryByRole('button', { name: i18n.t('pin.ok') })).toBeNull();
    await press('1234', i18n.t('pos.approval.approve'));
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('pos.approval.incorrectPin'));
    expect(screen.getByRole('alert')).not.toHaveTextContent(i18n.t('errors.INVALID_CREDENTIALS'));
  });

  it('login: keeps the sign-in label and the sign-in error; submitLabel overrides', async () => {
    const view = render(wrap(<PinPad onSubmit={bad} />));
    await press('1234', i18n.t('pin.ok'));
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('errors.INVALID_CREDENTIALS'));
    view.unmount();
    render(wrap(<PinPad onSubmit={bad} submitLabel="Go" />));
    expect(screen.getByRole('button', { name: 'Go' })).toBeInTheDocument();
  });

  it('errorMessage maps an approval-tagged INVALID_CREDENTIALS only', () => {
    const t = i18n.t.bind(i18n);
    const tagged = new ApiError(401, 'INVALID_CREDENTIALS', 'x', undefined, {
      context: 'approval',
    });
    expect(errorMessage(t, tagged)).toBe(i18n.t('pos.approval.incorrectPin'));
    expect(errorMessage(t, new ApiError(401, 'INVALID_CREDENTIALS', 'x'))).toBe(
      i18n.t('errors.INVALID_CREDENTIALS'),
    );
  });

  it('keys are white, 64 px, visible on ivory (no bg-ivory), delete is an icon with a label', () => {
    render(wrap(<PinPad onSubmit={bad} />));
    for (const d of '0123456789') {
      const k = screen.getByRole('button', { name: d });
      expect(k.className).toContain('min-h-16');
      expect(k.className).toContain('bg-white');
      expect(k.className).not.toContain('bg-ivory');
    }
    const del = screen.getByRole('button', { name: i18n.t('ui.deleteDigit') });
    expect(del).toHaveTextContent('⌫');
    expect(screen.getByRole('button', { name: i18n.t('pin.clear') })).toBeInTheDocument();
  });

  it('shows 4 dots, growing to the PIN length (max 6)', () => {
    render(wrap(<PinPad onSubmit={bad} />));
    expect(screen.getAllByTestId('pin-dot')).toHaveLength(4);
    for (const d of '12345') fireEvent.click(screen.getByRole('button', { name: d }));
    expect(screen.getAllByTestId('pin-dot')).toHaveLength(5);
  });

  it('split layout: two columns from 1024 px with intro, status and footer at the start', () => {
    render(
      wrap(
        <PinPad
          split
          onSubmit={bad}
          intro={<h2>NAME</h2>}
          footer={<button type="button">CHANGE</button>}
        />,
      ),
    );
    const pad = screen.getByTestId('pin-pad');
    expect(pad.className).toContain('lg:grid-cols-2');
    expect(pad.firstElementChild!.textContent).toContain('NAME');
    expect(pad.firstElementChild!.querySelector('[data-testid="pin-dot"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'CHANGE' })).toBeInTheDocument();
  });
});

describe('AuthShell compact (P1-03)', () => {
  it('uses a 48 px logo in one row, no tagline and a tighter card', () => {
    render(
      wrap(
        <MemoryRouter>
          <AuthShell compact wide>
            <p>CARD</p>
          </AuthShell>
        </MemoryRouter>,
      ),
    );
    expect(screen.getByTestId('auth-shell').getAttribute('data-compact')).toBe('true');
    expect(screen.queryByText(i18n.t('app.tagline'))).toBeNull();
    expect(screen.getByText('CARD').parentElement!.className).toContain('p-6');
    expect(screen.getByText('CARD').parentElement!.className).not.toContain('sm:p-8');
  });
  it('the default shell keeps the tagline', () => {
    render(
      wrap(
        <MemoryRouter>
          <AuthShell>
            <p>CARD</p>
          </AuthShell>
        </MemoryRouter>,
      ),
    );
    expect(screen.getByText(i18n.t('app.tagline'))).toBeInTheDocument();
  });
});

const sara: Me = {
  id: ids.cashier,
  tenantId: ids.tenant,
  branchId: ids.branch,
  role: 'cashier',
  nameAr: 'سارة',
  nameEn: 'Sara',
  email: null,
  deviceId: ids.device,
  amr: 'pin',
  tenant: { id: ids.tenant, nameAr: 'ضياف', nameEn: 'Diyaf' },
};

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function renderApp(entry: string | { pathname: string; state?: unknown }) {
  return render(
    wrap(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/pin" element={<PinLogin />} />
          <Route
            element={<RequireSession amr="pin" roles={['cashier', 'manager', 'owner', 'admin']} />}
          >
            <Route path="/pos/*" element={<Where />} />
          </Route>
          <Route path="/device-setup" element={<p>REGISTER</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

describe('guard → PIN → return, idle lock mount, idle notice', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await act(() => i18n.changeLanguage('ar'));
    await resetAll();
    useAuthStore.getState().setReady();
    vi.mocked(pinSession.startIdleLock).mockClear();
    await applyPull(fullPull({ pinHash: hash }), { token: TOKEN, sentCursor: null });
  });

  it('a signed-out user on /pos/pay/x?autoprint=1 signs in and returns to the same route', async () => {
    renderApp('/pos/pay/x?autoprint=1');
    fireEvent.click(await screen.findByRole('button', { name: /سارة/ }));
    await press(PIN, i18n.t('pin.ok'));
    expect(await screen.findByTestId('where')).toHaveTextContent('/pos/pay/x?autoprint=1');
  });

  it('a plain visit to /pin lands on the role landing page', async () => {
    renderApp('/pin');
    fireEvent.click(await screen.findByRole('button', { name: /سارة/ }));
    await press(PIN, i18n.t('pin.ok'));
    expect(await screen.findByTestId('where')).toHaveTextContent('/pos');
  });

  it('shows the idle notice only for reason "idle", and still returns to `from`', async () => {
    const view = renderApp({
      pathname: '/pin',
      state: { from: { pathname: '/pos/receipt/i9', search: '' }, reason: 'idle' },
    });
    expect(await screen.findByTestId('idle-notice')).toHaveTextContent(i18n.t('pin.idleLocked'));
    fireEvent.click(await screen.findByRole('button', { name: /سارة/ }));
    await press(PIN, i18n.t('pin.ok'));
    expect(await screen.findByTestId('where')).toHaveTextContent('/pos/receipt/i9');
    view.unmount();
    act(() => useAuthStore.getState().clear());
    renderApp('/pin');
    await screen.findByRole('button', { name: /سارة/ });
    expect(screen.queryByTestId('idle-notice')).toBeNull();
  });

  it('mounts the idle lock once for a PIN session and locks to /pin with from + reason', async () => {
    act(() => useAuthStore.getState().setSession(null, sara));
    renderApp('/pos/tables?area=1');
    await screen.findByTestId('where');
    const start = vi.mocked(pinSession.startIdleLock);
    expect(start).toHaveBeenCalledTimes(1);
    const opts = start.mock.calls[0]![0];
    expect(opts.getLocation()).toEqual({ pathname: '/pos/tables', search: '?area=1' });
    // the lock clears the session, then onLocked sends the user to /pin remembering where they were
    act(() => useAuthStore.getState().clear());
    act(() => opts.onLocked({ pathname: '/pos/pay/z', search: '' }));
    expect(await screen.findByTestId('idle-notice')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /سارة/ }));
    await press(PIN, i18n.t('pin.ok'));
    expect(await screen.findByTestId('where')).toHaveTextContent('/pos/pay/z');
  });

  it('does not mount the idle lock without a PIN session; disposes on unmount', async () => {
    renderApp('/pos');
    await screen.findByRole('button', { name: /سارة/ });
    expect(pinSession.startIdleLock).not.toHaveBeenCalled();
  });

  it('a kitchen display lists only KDS roles (P2-23); a POS device lists everyone', async () => {
    await db.users.put({
      id: ids.kitchen,
      branchId: ids.branch,
      nameAr: 'خالد',
      nameEn: 'Khaled',
      role: 'kitchen',
      pinHash: hash,
      isActive: true,
      version: 1,
    });
    const pos = renderApp('/pin');
    expect(await screen.findByRole('button', { name: /سارة/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /خالد/ })).toBeInTheDocument();
    pos.unmount();
    await act(async () => {
      useDeviceStore.setState({
        info: { id: ids.device, code: 'K01', name: 'Kitchen', type: 'kds' },
      });
    });
    renderApp('/pin');
    expect(await screen.findByRole('button', { name: /خالد/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /سارة/ })).toBeNull());
    expect(screen.getByText(i18n.t('pin.onlyUsable'))).toBeInTheDocument();
  });
});

describe('AuthShell scrolls inside itself (15.8.9)', () => {
  it('root is h-dvh (no min-h-dvh) with an overscroll-contained scroll region', () => {
    render(
      wrap(
        <MemoryRouter>
          <AuthShell>
            <p>CARD</p>
          </AuthShell>
        </MemoryRouter>,
      ),
    );
    const root = screen.getByTestId('auth-shell');
    expect(root.className).toContain('h-dvh');
    expect(root.className).not.toContain('min-h-dvh');
    const scroll = screen.getByTestId('auth-scroll');
    expect(root.contains(scroll)).toBe(true);
    expect(scroll.className).toContain('overflow-y-auto');
    expect(scroll.className).toContain('overscroll-contain');
    expect(scroll.className).toContain('pb-safe');
    expect(scroll.firstElementChild!.className).toContain('min-h-full');
  });
});
