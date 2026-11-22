import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Logo } from '../../components/Logo';
import { LangToggle } from '../../components/LangToggle';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Toaster } from '../../components/ui/Toaster';
import { platformApi, refreshPlatformSession } from '../../lib/platform-api';
import { usePlatformAuthStore } from '../../stores/platform-auth-store';
import { DemoRibbon } from './DemoRibbon';

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * Console shell + guard (RequirePlatformAdmin). Mounted outside BootGate and the tenant guards.
 * It only reads the platform store.
 */
export function PlatformLayout() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const ready = usePlatformAuthStore((s) => s.ready);
  const admin = usePlatformAuthStore((s) => s.admin);
  const online = useOnline();

  useEffect(() => {
    if (!usePlatformAuthStore.getState().ready) {
      void refreshPlatformSession().then((r) => {
        if (!r) usePlatformAuthStore.getState().setReady();
      });
    }
  }, []);

  if (!ready) {
    return (
      <div className="grid h-dvh place-items-center bg-ivory text-ink-soft" role="status">
        {t('app.loading')}
      </div>
    );
  }
  if (!admin) {
    return <Navigate to="/platform/login" replace state={{ from: loc.pathname }} />;
  }

  const logout = async () => {
    try {
      await platformApi.logout();
    } catch {
      /* the session is dropped locally either way */
    }
    usePlatformAuthStore.getState().clear();
    qc.removeQueries({ queryKey: ['platform'] });
    void navigate('/platform/login', { replace: true });
  };

  const link = ({ isActive }: { isActive: boolean }) =>
    `inline-flex min-h-12 items-center rounded-2xl px-4 text-base font-medium whitespace-nowrap ${
      isActive ? 'bg-primary text-white' : 'text-ink active:bg-primary-soft'
    }`;

  return (
    <div
      className="h-dvh overflow-y-auto overscroll-contain bg-ivory text-ink"
      data-testid="platform-shell"
    >
      <DemoRibbon env={admin.deployEnv} />
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
          <div className="flex items-center gap-2">
            <Logo size={36} />
            <span className="text-lg font-bold text-primary">{t('platform.title')}</span>
          </div>
          <div className="ms-auto flex items-center gap-2">
            <LangToggle />
            <Button variant="outline" onClick={() => void logout()}>
              {t('common.logout')}
            </Button>
          </div>
          <nav aria-label={t('platform.title')} className="flex w-full gap-1 overflow-x-auto">
            <NavLink to="/platform" end className={link}>
              {t('platform.nav.tenants')}
            </NavLink>
            <NavLink to="/platform/audit" className={link}>
              {t('platform.nav.audit')}
            </NavLink>
            <NavLink to="/platform/account" className={link}>
              {t('platform.nav.account')}
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        {!online && (
          <div className="mb-4">
            <Alert tone="warn">{t('platform.offline')}</Alert>
          </div>
        )}
        <Outlet />
      </main>
      <Toaster />
    </div>
  );
}
