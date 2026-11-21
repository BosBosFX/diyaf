import { useEffect, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { landingFor } from '../lib/session';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { useOpenShift } from '../db/repos';
import { startIdleLock } from '../features/auth/pin-session';
import type { Role } from '../lib/types';

export function Splash() {
  const { t } = useTranslation();
  return (
    <div className="flex h-dvh items-center justify-center bg-ivory text-ink-soft">
      {t('app.loading')}
    </div>
  );
}

function useBooted() {
  const ready = useAuthStore((s) => s.ready);
  const loaded = useDeviceStore((s) => s.loaded);
  return ready && loaded;
}

export function Home() {
  const booted = useBooted();
  const user = useAuthStore((s) => s.user);
  const hasDevice = useDeviceStore((s) => s.deviceToken !== null);
  if (!booted) return <Splash />;
  return <Navigate to={landingFor(user, hasDevice)} replace />;
}

/**
 * Idle auto-lock of running POS screens (X1 item 9, decision #136). Mounted once under a PIN
 * `RequireSession`; `startIdleLock` itself ignores `/kds`, `/pin` and `/admin/**`. When it locks
 * (hooks ran, session cleared) we go to /pin remembering where the user was, so unlocking returns
 * to the same route (`returnPathFor`) and /pin shows the idle notice.
 */
export function IdleLock() {
  const location = useLocation();
  const navigate = useNavigate();
  const locRef = useRef(location);
  const navRef = useRef(navigate);
  useEffect(() => {
    locRef.current = location;
    navRef.current = navigate;
  });

  useEffect(
    () =>
      startIdleLock({
        getLocation: () => ({ pathname: locRef.current.pathname, search: locRef.current.search }),
        onLocked: (from) =>
          void navRef.current('/pin', { replace: true, state: { from, reason: 'idle' } }),
      }),
    [],
  );
  return null;
}

/** Requires a session; `pwd` restricts to password sessions, `roles` to given roles. */
export function RequireSession({ amr, roles }: { amr?: 'pwd' | 'pin'; roles?: Role[] }) {
  const booted = useBooted();
  const user = useAuthStore((s) => s.user);
  const hasDevice = useDeviceStore((s) => s.deviceToken !== null);
  const location = useLocation();
  if (!booted) return <Splash />;
  if (!user) {
    // Signed out on a bound device: remember the route so the PIN returns to it (P2-24).
    if (hasDevice && amr !== 'pwd') {
      return (
        <Navigate
          to="/pin"
          replace
          state={{ from: { pathname: location.pathname, search: location.search } }}
        />
      );
    }
    return <Navigate to="/login" replace />;
  }
  if ((amr && user.amr !== amr) || (roles && !roles.includes(user.role))) {
    return <Navigate to={landingFor(user, hasDevice)} replace />;
  }
  return (
    <>
      {user.amr === 'pin' && <IdleLock />}
      <Outlet />
    </>
  );
}

/** Back-office shell: owner/admin, plus managers for their reduced set (decision #107). */
export function RequireAdminAuth() {
  return <RequireSession amr="pwd" roles={['owner', 'admin', 'manager']} />;
}

/** Owner/admin-only back-office routes; a manager is sent back to the dashboard. */
export function RequireOwnerAdmin() {
  const role = useAuthStore((s) => s.user?.role);
  if (role !== 'owner' && role !== 'admin') return <Navigate to="/admin" replace />;
  return <Outlet />;
}

/** Wait for boot before rendering a public auth screen. */
export function BootGate() {
  return useBooted() ? <Outlet /> : <Splash />;
}

/** POS screens that sell need an open shift on this device (ARCHITECTURE §11.1). */
export function RequireOpenShift() {
  const shift = useOpenShift();
  if (shift === undefined) return <Splash />;
  if (shift === null) return <Navigate to="/pos/shift/open" replace />;
  return <Outlet />;
}
