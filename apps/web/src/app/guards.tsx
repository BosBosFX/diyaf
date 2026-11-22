import { useEffect, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BLOCKED_SLUG, setPasswordAccessBlockedHandler } from '../lib/api-client';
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

/**
 * Where the next signed-out redirect should go instead of the default (/pin or /login). The device
 * gate's block screen sets it before `logout()`: with a data router, `navigate()` completes
 * asynchronously, so the store clear re-renders `RequireSession` first and its own redirect would
 * win (even with `flushSync`). Cleared when the redirecting guard unmounts (§17.3).
 */
let signOutTarget: string | null = null;
export function setSignOutTarget(to: string | null): void {
  signOutTarget = to;
}

/**
 * M14 (#158-#160): a 403 TENANT_SUSPENDED | BRANCH_INACTIVE in a password session ends it and shows
 * the public /blocked/:reason (no session needed). The sign-out redirect target is set first, the
 * same way the device gate's block screen does, so the guard's own /login redirect does not win.
 */
setPasswordAccessBlockedHandler((code) => {
  setSignOutTarget(`/blocked/${BLOCKED_SLUG[code]}`);
  useAuthStore.getState().clear();
});

/** Where a password session whose temporary password is still active must go (#165). */
export const CHANGE_PASSWORD_PATH = '/change-password';

function SignedOutRedirect({ hasDevice, amr }: { hasDevice: boolean; amr?: 'pwd' | 'pin' }) {
  const location = useLocation();
  const to = signOutTarget;
  useEffect(
    () => () => {
      signOutTarget = null;
    },
    [],
  );
  if (to) return <Navigate to={to} replace />;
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

/** Requires a session; `pwd` restricts to password sessions, `roles` to given roles. */
export function RequireSession({ amr, roles }: { amr?: 'pwd' | 'pin'; roles?: Role[] }) {
  const location = useLocation();
  const booted = useBooted();
  const user = useAuthStore((s) => s.user);
  const hasDevice = useDeviceStore((s) => s.deviceToken !== null);
  if (!booted) return <Splash />;
  if (!user) return <SignedOutRedirect hasDevice={hasDevice} amr={amr} />;
  if ((amr && user.amr !== amr) || (roles && !roles.includes(user.role))) {
    return <Navigate to={landingFor(user, hasDevice)} replace />;
  }
  // #165: a console-issued temporary password must be changed before anything else.
  if (user.amr === 'pwd' && user.mustChangePassword && location.pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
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

/**
 * Tenant-level back-office routes (modifiers, stations, tenant settings): a branch-bound admin is
 * sent back to the dashboard (ARCHITECTURE §19.7). The server rejects their writes anyway.
 */
export function RequireTenantWide() {
  const branchId = useAuthStore((s) => s.user?.branchId ?? null);
  if (branchId !== null) return <Navigate to="/admin" replace />;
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
