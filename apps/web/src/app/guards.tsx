import { Navigate, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { landingFor } from '../lib/session';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import type { Role } from '../lib/types';

export function Splash() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-ivory text-ink-soft">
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

/** Requires a session; `pwd` restricts to password sessions, `roles` to given roles. */
export function RequireSession({ amr, roles }: { amr?: 'pwd' | 'pin'; roles?: Role[] }) {
  const booted = useBooted();
  const user = useAuthStore((s) => s.user);
  const hasDevice = useDeviceStore((s) => s.deviceToken !== null);
  if (!booted) return <Splash />;
  if (!user) return <Navigate to={hasDevice && amr !== 'pwd' ? '/pin' : '/login'} replace />;
  if ((amr && user.amr !== amr) || (roles && !roles.includes(user.role))) {
    return <Navigate to={landingFor(user, hasDevice)} replace />;
  }
  return <Outlet />;
}

export function RequireAdminAuth() {
  return <RequireSession amr="pwd" roles={['owner', 'admin']} />;
}

/** Wait for boot before rendering a public auth screen. */
export function BootGate() {
  return useBooted() ? <Outlet /> : <Splash />;
}
