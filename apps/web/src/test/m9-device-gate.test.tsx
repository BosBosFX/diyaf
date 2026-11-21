import { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import {
  RouterProvider,
  createMemoryRouter,
  useLocation,
  Outlet,
  type RouteObject,
} from 'react-router';
import type { Me } from '../lib/types';
import i18n from '../i18n';
import { Dialog } from '../components/ui/Dialog';
import { DeviceGate } from '../app/device-gate/DeviceGate';
import { RequireSession } from '../app/guards';
import { __resetDeviceClassForTests, useDeviceClass } from '../lib/device-class';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { mockDevice, mockViewport } from './utils/viewport';

const me = (role: Me['role'], amr: Me['amr']): Me => ({
  id: 'u1',
  tenantId: 't1',
  branchId: null,
  role,
  nameAr: 'م',
  nameEn: 'U',
  email: null,
  deviceId: null,
  amr,
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
});

describe('useDeviceClass', () => {
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    __resetDeviceClassForTests();
  });
  function Show() {
    return <div data-testid="cls">{useDeviceClass()}</div>;
  }
  it('follows the viewport and ignores a height-only shrink', () => {
    restore = mockViewport(1280, 800);
    __resetDeviceClassForTests();
    render(<Show />);
    expect(screen.getByTestId('cls')).toHaveTextContent('ok');
    act(() => {
      mockDevice({
        screenWidth: 1280,
        screenHeight: 800,
        viewportWidth: 1280,
        viewportHeight: 400,
      });
    });
    expect(screen.getByTestId('cls')).toHaveTextContent('ok');
    act(() => {
      mockViewport(390, 844);
    });
    expect(screen.getByTestId('cls')).toHaveTextContent('handset');
    act(() => {
      mockViewport(700, 1000);
    });
    expect(screen.getByTestId('cls')).toHaveTextContent('narrow');
  });
});

describe('DeviceGate', () => {
  let restore: (() => void) | undefined;
  const mount = vi.fn();
  const unmount = vi.fn();
  function Probe() {
    useEffect(() => {
      mount();
      return () => unmount();
    }, []);
    return <div data-testid="probe">child</div>;
  }
  function Where() {
    const l = useLocation();
    return <div data-testid="where">{l.pathname}</div>;
  }
  const rootRoutes = (gate: RouteObject): RouteObject[] => [
    {
      element: (
        <>
          <Where />
          <Outlet />
        </>
      ),
      children: [
        { path: '/login', element: <div>login</div> },
        { path: '/admin', element: <div>admin</div> },
        { path: '/pin', element: <div>pin</div> },
        gate,
      ],
    },
  ];
  /** Data router, like the real createBrowserRouter: `flushSync` only applies to data routers. */
  function renderRoutes(path: string, routes: RouteObject[]) {
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    return render(
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>,
    );
  }
  function renderApp(path: string, narrow = true) {
    return renderRoutes(
      path,
      rootRoutes({
        element: <RequireSession />,
        children: [
          {
            element: <DeviceGate surface="pos" narrow={narrow} />,
            children: [{ path: '/pos', element: <Probe /> }],
          },
        ],
      }),
    );
  }
  const signIn = (role: Me['role'], amr: Me['amr'] = 'pin') =>
    act(() => useAuthStore.getState().setSession(null, me(role, amr)));

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    mount.mockClear();
    unmount.mockClear();
    useAuthStore.setState({ ready: true, user: null, accessToken: null });
    useDeviceStore.setState({ loaded: true, deviceToken: 'dev-token' });
    restore = mockViewport(1280, 800);
    __resetDeviceClassForTests();
  });
  afterEach(() => {
    restore?.();
    __resetDeviceClassForTests();
    useAuthStore.setState({ user: null, accessToken: null });
    useDeviceStore.setState({ deviceToken: null });
  });

  it('ok: children visible, no overlay', () => {
    signIn('cashier');
    renderApp('/pos');
    expect(screen.getByTestId('probe')).toBeVisible();
    expect(screen.queryByTestId('device-block')).toBeNull();
    expect(screen.queryByTestId('device-narrow')).toBeNull();
  });

  it('hides but never unmounts across ok -> handset -> ok', () => {
    signIn('cashier');
    renderApp('/pos');
    act(() => {
      mockViewport(390, 844);
    });
    const block = screen.getByTestId('device-block');
    expect(block).toHaveAttribute('data-surface', 'pos');
    expect(screen.getByTestId('device-gate-content')).toHaveClass('hidden');
    expect(screen.getByTestId('device-gate-content')).toHaveAttribute('inert');
    act(() => {
      mockViewport(1280, 800);
    });
    expect(screen.queryByTestId('device-block')).toBeNull();
    expect(screen.getByTestId('device-gate-content')).not.toHaveClass('hidden');
    expect(mount).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
  });

  it('narrow class shows the narrow screen, or the children when narrow=false', () => {
    signIn('cashier');
    restore = mockViewport(700, 1000);
    __resetDeviceClassForTests();
    const first = renderApp('/pos');
    expect(screen.getByTestId('device-narrow')).toBeInTheDocument();
    expect(screen.getByTestId('device-gate-content')).toHaveClass('hidden');
    first.unmount();
    renderApp('/pos', false);
    expect(screen.queryByTestId('device-narrow')).toBeNull();
    expect(screen.getByTestId('probe')).toBeVisible();
  });

  async function blocked(role: Me['role'], amr: Me['amr']) {
    restore = mockViewport(390, 844);
    __resetDeviceClassForTests();
    signIn(role, amr);
    renderApp('/pos');
  }

  it('PIN cashier: only Lock, lands on /pin', async () => {
    await blocked('cashier', 'pin');
    expect(screen.queryByTestId('device-block-backoffice')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId('device-block-lock'));
    });
    expect(useAuthStore.getState().user).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/pin');
    expect(useDeviceStore.getState().deviceToken).toBe('dev-token');
  });

  it('PIN owner: Open back office lands on /login (not /pin), binding kept; Lock goes to /pin', async () => {
    await blocked('owner', 'pin');
    expect(screen.getByText(/email and password/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('device-block-backoffice'));
    });
    expect(useAuthStore.getState().user).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
    expect(useDeviceStore.getState().deviceToken).toBe('dev-token');
  });

  it('PIN owner: Lock lands on /pin', async () => {
    await blocked('manager', 'pin');
    await act(async () => {
      fireEvent.click(screen.getByTestId('device-block-lock'));
    });
    expect(screen.getByTestId('where')).toHaveTextContent('/pin');
  });

  it('anonymous sign-in button goes to /login', () => {
    restore = mockViewport(390, 844);
    __resetDeviceClassForTests();
    renderRoutes(
      '/x',
      rootRoutes({
        element: <DeviceGate surface="kds" />,
        children: [{ path: '/x', element: <Probe /> }],
      }),
    );
    expect(screen.getByTestId('device-block')).toHaveAttribute('data-surface', 'kds');
    fireEvent.click(screen.getByTestId('device-block-signin'));
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
  });

  it('password manager goes to /admin; password cashier logs out to /login', async () => {
    await blocked('manager', 'pwd');
    fireEvent.click(screen.getByTestId('device-block-backoffice'));
    expect(screen.getByTestId('where')).toHaveTextContent('/admin');
  });

  it('password cashier: Log out lands on /login', async () => {
    await blocked('cashier', 'pwd');
    await act(async () => {
      fireEvent.click(screen.getByTestId('device-block-logout'));
    });
    expect(useAuthStore.getState().user).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
  });

  it('a block-screen logout from /pin leaves no stale target for a later lock', async () => {
    restore = mockViewport(390, 844);
    __resetDeviceClassForTests();
    signIn('cashier', 'pwd');
    const routes = rootRoutes({
      element: <DeviceGate surface="pos" narrow={false} />,
      children: [{ path: '/pin-probe', element: <Probe /> }],
    });
    routes[0]!.children!.push({
      element: <RequireSession />,
      children: [{ path: '/pos', element: <div>pos</div> }],
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/pin-probe'] });
    render(
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('device-block-logout'));
    });
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
    signIn('cashier', 'pin');
    await act(async () => {
      await router.navigate('/pos');
    });
    expect(screen.getByTestId('where')).toHaveTextContent('/pos');
    await act(async () => {
      useAuthStore.getState().clear();
    });
    expect(screen.getByTestId('where')).toHaveTextContent('/pin');
  });

  it('a dialog open behind the block overlay ignores Escape and is inert', () => {
    const onClose = vi.fn();
    function WithDialog() {
      return (
        <Dialog open onClose={onClose} title="T">
          <p>body</p>
        </Dialog>
      );
    }
    signIn('cashier');
    renderRoutes(
      '/pos',
      rootRoutes({
        element: <RequireSession />,
        children: [
          {
            element: <DeviceGate surface="pos" />,
            children: [{ path: '/pos', element: <WithDialog /> }],
          },
        ],
      }),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      mockViewport(390, 844);
    });
    expect(screen.getByRole('dialog', { hidden: true, name: 'T' }).parentElement).toHaveAttribute(
      'inert',
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
