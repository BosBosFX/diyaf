import { createBrowserRouter } from 'react-router';
import { AdminLayout } from './components/layout/AdminLayout';
import {
  BootGate,
  Home,
  RequireAdminAuth,
  RequireOpenShift,
  RequireOwnerAdmin,
  RequireSession,
} from './app/guards';
import { DevicesPage } from './features/admin/DevicesPage';
import { FloorPage } from './features/admin/FloorPage';
import { MenuPage } from './features/admin/MenuPage';
import { ModifiersPage } from './features/admin/ModifiersPage';
import { SettingsPage } from './features/admin/SettingsPage';
import { StaffPage } from './features/admin/StaffPage';
import { StationsPage } from './features/admin/StationsPage';
import { AdminLogin } from './features/auth/AdminLogin';
import { DeviceRevoked } from './features/auth/DeviceRevoked';
import { PinLogin } from './features/auth/PinLogin';
import { RegisterDevice } from './features/auth/RegisterDevice';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { ExpensesPage } from './features/expenses/ExpensesPage';
import { ReportPage } from './features/reports/ReportPage';
import { ReportsListPage } from './features/reports/ReportsListPage';
import { KdsPage } from './features/kds/KdsPage';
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
  { path: '/', element: <Home /> },
  // Public: shown after DEVICE_REVOKED, no session needed (decision #62).
  { path: '/device-revoked', element: <DeviceRevoked /> },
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
      {
        element: <RequireOwnerAdmin />,
        children: [{ path: '/device-setup', element: <RegisterDevice /> }],
      },
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'reports', element: <ReportsListPage /> },
          { path: 'reports/:report', element: <ReportPage /> },
          { path: 'expenses', element: <ExpensesPage /> },
          {
            element: <RequireOwnerAdmin />,
            children: [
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
    ],
  },
  {
    element: <RequireSession amr="pin" roles={['cashier', 'manager', 'owner', 'admin']} />,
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
  {
    element: <RequireSession amr="pin" roles={['kitchen', 'manager', 'owner', 'admin']} />,
    children: [{ path: '/kds', element: <KdsPage /> }],
  },
  { path: '*', element: <Home /> },
]);
