import { useEffect } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Logo } from '../../components/Logo';
import { LangToggle } from '../../components/LangToggle';
import { Toaster } from '../../components/ui/Toaster';
import { useKitchenFeed, subscribeKitchenReady } from '../../sync/kitchen-feed';
import { toast } from '../../stores/toast-store';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';
import { SyncPill } from './SyncPill';

const NAV = [
  { to: '/pos', key: 'sell', end: true },
  { to: '/pos/tables', key: 'tables' },
  { to: '/pos/orders', key: 'orders' },
  { to: '/pos/sales', key: 'sales' },
  { to: '/pos/shift', key: 'shift' },
] as const;

/** POS shell (ARCHITECTURE §11.1): device, cashier, sync pill, nav, language, lock. */
export function PosLayout() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const device = useDeviceStore((s) => s.info);
  useKitchenFeed();
  useEffect(
    () =>
      subscribeKitchenReady((n) =>
        toast.success({ key: 'pos.kitchen.readyToast', params: { label: n.ticketLabel } }),
      ),
    [t],
  );
  const name = user ? (i18n.language === 'ar' ? user.nameAr : user.nameEn) : '';

  const lock = () => {
    // The shift stays open; only the session ends. Unsaved drafts are auto-saved on unmount.
    useAuthStore.getState().clear();
    void navigate('/pin', { replace: true });
  };

  return (
    <div className="flex h-dvh flex-col bg-ivory">
      <header className="flex min-h-16 shrink-0 items-center gap-3 bg-primary px-4 text-white">
        <Logo size={36} />
        <div className="shrink-0 whitespace-nowrap leading-tight">
          <div className="text-lg font-bold">{name}</div>
          <div className="text-sm text-white/80">
            {t(`roles.${user?.role ?? 'cashier'}`)}
            {device && (
              <>
                {' · '}
                <bdi dir="ltr">{device.code}</bdi>
              </>
            )}
          </div>
        </div>
        <nav className="ms-4 flex gap-1" aria-label={t('pos.nav.label')}>
          {NAV.map((n) => (
            <NavLink
              key={n.key}
              to={n.to}
              end={'end' in n ? n.end : false}
              className={({ isActive }) =>
                `flex min-h-12 items-center rounded-2xl px-4 text-lg font-medium ${
                  isActive ? 'bg-white text-primary' : 'text-white active:bg-white/20'
                }`
              }
            >
              {t(`pos.nav.${n.key}`)}
            </NavLink>
          ))}
        </nav>
        <div className="flex-1" />
        <SyncPill />
        <LangToggle className="text-ink" />
        <button
          type="button"
          onClick={lock}
          className="min-h-12 shrink-0 rounded-2xl bg-white/15 px-4 text-lg font-medium text-white active:bg-white/30"
        >
          {t('pos.lock')}
        </button>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
      <Toaster />
    </div>
  );
}
