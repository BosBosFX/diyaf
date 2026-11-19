import { createBrowserRouter } from 'react-router';
import { AdminLayout } from './components/layout/AdminLayout';
import { BootGate, Home, RequireAdminAuth, RequireSession } from './app/guards';
import { DevicesPage } from './features/admin/DevicesPage';
import { FloorPage } from './features/admin/FloorPage';
import { MenuPage } from './features/admin/MenuPage';
import { ModifiersPage } from './features/admin/ModifiersPage';
import { SettingsPage } from './features/admin/SettingsPage';
import { StaffPage } from './features/admin/StaffPage';
import { StationsPage } from './features/admin/StationsPage';
import { Placeholder } from './features/admin/Placeholder';
import { AdminLogin } from './features/auth/AdminLogin';
import { PinLogin } from './features/auth/PinLogin';
import { RegisterDevice } from './features/auth/RegisterDevice';
import { KdsPage, PosPage } from './features/pos/Stations';

const page = (titleKey: string) => <Placeholder titleKey={titleKey} />;

export const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  {
    element: <BootGate />,
    children: [
      { path: '/login', element: <AdminLogin /> },
      { path: '/pin', element: <PinLogin /> },
    ],
  },
  {
    element: <RequireAdminAuth />,
    children: [
      { path: '/device-setup', element: <RegisterDevice /> },
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: page('pages.dashboard') },
          { path: 'menu', element: <MenuPage /> },
          { path: 'modifiers', element: <ModifiersPage /> },
          { path: 'stations', element: <StationsPage /> },
          { path: 'tables', element: <FloorPage /> },
          { path: 'staff', element: <StaffPage /> },
          { path: 'devices', element: <DevicesPage /> },
          { path: 'settings', element: <SettingsPage /> },
        ],
      },
    ],
  },
  {
    element: <RequireSession amr="pin" roles={['cashier', 'manager', 'owner', 'admin']} />,
    children: [{ path: '/pos', element: <PosPage /> }],
  },
  {
    element: <RequireSession amr="pin" roles={['kitchen', 'manager', 'owner', 'admin']} />,
    children: [{ path: '/kds', element: <KdsPage /> }],
  },
  { path: '*', element: <Home /> },
]);
