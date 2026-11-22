import type { ComponentType } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';

/** Route-level code split (decision #123): the admin subtree and /kds load on first visit. */
function lazy<M>(load: () => Promise<M>, name: keyof M): RouteObject['lazy'] {
  return async () => ({ Component: (await load())[name] as ComponentType });
}
import { AccessBlockedGate } from './app/access-gate/AccessBlockedGate';
import { DeviceGate } from './app/device-gate/DeviceGate';
import {
  BootGate,
  Home,
  RequireAdminAuth,
  RequireOpenShift,
  RequireOwnerAdmin,
  RequireSession,
  RequireTenantWide,
} from './app/guards';
import { AccountBlocked } from './features/auth/AccountBlocked';
import { AdminLogin } from './features/auth/AdminLogin';
import { ChangePassword } from './features/auth/ChangePassword';
import { platformRoutes } from './features/platform/routes';
import { DeviceRevoked } from './features/auth/DeviceRevoked';
import { PinLogin } from './features/auth/PinLogin';
import { RegisterDevice } from './features/auth/RegisterDevice';
import { OpenShiftPage } from './features/pos/OpenShiftPage';
import { OrdersPage } from './features/pos/OrdersPage';
import { PayPage } from './features/pos/pay/PayPage';
import { ReceiptPage } from './features/pos/receipt/ReceiptPage';
import { SalesPage } from './features/pos/sales/SalesPage';
import { ShiftClosePage } from './features/shifts/ShiftClosePage';
import { ShiftPage } from './features/shifts/ShiftPage';
import { ShiftReportPage } from './features/shifts/ShiftReportPage';
import { PosLayout } from './features/pos/PosLayout';
import { SellPage } from './features/pos/SellPage';
import { TablesPage } from './features/pos/TablesPage';

export const router = createBrowserRouter([
  // M14 console (#163): lazy, online-only, outside BootGate and every tenant guard.
  ...platformRoutes,
  { path: '/', element: <Home /> },
  // Public: shown after DEVICE_REVOKED, no session needed (decision #62).
  { path: '/device-revoked', element: <DeviceRevoked /> },
  // Public: shown after a 403 TENANT_SUSPENDED | BRANCH_INACTIVE in a back-office session (#158-#160).
  { path: '/blocked/:reason', element: <AccountBlocked /> },
  // Public: the user guide works offline and with no session (decision #138).
  { path: '/help', lazy: lazy(() => import('./features/help/HelpPage'), 'HelpPage') },
  { path: '/help/:chapter', lazy: lazy(() => import('./features/help/HelpPage'), 'HelpPage') },
  {
    element: <BootGate />,
    children: [
      { path: '/login', element: <AdminLogin /> },
      {
        element: <AccessBlockedGate />,
        children: [
          {
            element: <DeviceGate surface="pos" narrow={false} />,
            children: [{ path: '/pin', element: <PinLogin /> }],
          },
        ],
      },
    ],
  },
  {
    element: <RequireAdminAuth />,
    children: [
      // #165: the only route a temporary-password session may use.
      { path: '/change-password', element: <ChangePassword /> },
      {
        element: <RequireOwnerAdmin />,
        children: [
          {
            element: <DeviceGate surface="pos" narrow={false} />,
            children: [{ path: '/device-setup', element: <RegisterDevice /> }],
          },
        ],
      },
      {
        path: '/admin',
        lazy: lazy(() => import('./components/layout/AdminLayout'), 'AdminLayout'),
        children: [
          {
            index: true,
            lazy: lazy(() => import('./features/dashboard/DashboardPage'), 'DashboardPage'),
          },
          {
            path: 'reports',
            lazy: lazy(() => import('./features/reports/ReportsListPage'), 'ReportsListPage'),
          },
          {
            path: 'reports/:report',
            lazy: lazy(() => import('./features/reports/ReportPage'), 'ReportPage'),
          },
          {
            path: 'expenses',
            lazy: lazy(() => import('./features/expenses/ExpensesPage'), 'ExpensesPage'),
          },
          {
            element: <RequireOwnerAdmin />,
            children: [
              { path: 'menu', lazy: lazy(() => import('./features/admin/MenuPage'), 'MenuPage') },
              {
                element: <RequireTenantWide />,
                children: [
                  {
                    path: 'modifiers',
                    lazy: lazy(() => import('./features/admin/ModifiersPage'), 'ModifiersPage'),
                  },
                  {
                    path: 'stations',
                    lazy: lazy(() => import('./features/admin/StationsPage'), 'StationsPage'),
                  },
                  {
                    path: 'settings',
                    lazy: lazy(() => import('./features/admin/SettingsPage'), 'SettingsPage'),
                  },
                ],
              },
              {
                path: 'tables',
                lazy: lazy(() => import('./features/admin/FloorPage'), 'FloorPage'),
              },
              {
                path: 'staff',
                lazy: lazy(() => import('./features/admin/StaffPage'), 'StaffPage'),
              },
              {
                path: 'devices',
                lazy: lazy(() => import('./features/admin/DevicesPage'), 'DevicesPage'),
              },
              {
                path: 'branches',
                lazy: lazy(() => import('./features/admin/BranchesPage'), 'BranchesPage'),
              },
              {
                path: 'opening-balances',
                lazy: lazy(
                  () => import('./features/opening-balances/OpeningBalancesPage'),
                  'OpeningBalancesPage',
                ),
              },
            ],
          },
        ],
      },
    ],
  },
  {
    element: <RequireSession amr="pin" roles={['cashier', 'manager', 'owner', 'admin']} />,
    children: [
      {
        element: <AccessBlockedGate />,
        children: [
          {
            element: <DeviceGate surface="pos" />,
            children: [
              // Receipt: session only (no shift, no POS header) so a reprint works after the shift closes.
              { path: '/pos/receipt/:invoiceId', element: <ReceiptPage /> },
              // Shift report (X/Z): session only, outside the shell, so the Z can print after the close.
              { path: '/pos/shift/report/:shiftId', element: <ShiftReportPage /> },
              {
                path: '/pos',
                element: <PosLayout />,
                children: [
                  { path: 'shift/open', element: <OpenShiftPage /> },
                  {
                    element: <RequireOpenShift />,
                    children: [
                      { index: true, element: <SellPage /> },
                      { path: 'order/:orderId', element: <SellPage /> },
                      { path: 'tables', element: <TablesPage /> },
                      { path: 'orders', element: <OrdersPage /> },
                      { path: 'pay/:orderId', element: <PayPage /> },
                      { path: 'sales', element: <SalesPage /> },
                      { path: 'shift', element: <ShiftPage /> },
                      { path: 'shift/close', element: <ShiftClosePage /> },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    element: <RequireSession amr="pin" roles={['kitchen', 'manager', 'owner', 'admin']} />,
    children: [
      {
        element: <AccessBlockedGate />,
        children: [
          {
            element: <DeviceGate surface="kds" />,
            children: [
              { path: '/kds', lazy: lazy(() => import('./features/kds/KdsPage'), 'KdsPage') },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Home /> },
]);
