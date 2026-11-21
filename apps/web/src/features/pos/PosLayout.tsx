import { useEffect } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Logo } from '../../components/Logo';
import { LangToggle } from '../../components/LangToggle';
import { HelpButton } from '../help/HelpButton';
import { AppShell } from '../../components/layout/AppShell';
import { BottomTabBar } from '../../components/layout/BottomTabBar';
import type { NavItem } from '../../components/layout/Sidebar';
import { Icon } from '../../components/ui/icons';
import { Toaster } from '../../components/ui/Toaster';
import { useBreakpoint } from '../../lib/breakpoints';
import { useKitchenFeed, subscribeKitchenReady } from '../../sync/kitchen-feed';
import { toast } from '../../stores/toast-store';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';
import { useSyncStatus } from '../../sync/status';
import { SyncPill } from './SyncPill';

const NAV = [
  { to: '/pos', key: 'sell', icon: 'sell', end: true },
  { to: '/pos/tables', key: 'tables', icon: 'tables' },
  { to: '/pos/orders', key: 'orders', icon: 'orders' },
  { to: '/pos/sales', key: 'sales', icon: 'sales' },
  { to: '/pos/shift', key: 'shift', icon: 'shift' },
] as const;

/** Focused flows with their own Back/Cancel: no phone tab bar (ARCHITECTURE 15.8.8). */
const FOCUSED = [/^\/pos\/pay(\/|$)/, /^\/pos\/shift\/(open|close)(\/|$)/];

/**
 * POS shell on `AppShell` (ARCHITECTURE 15.8.8): fixed primary header, the offline strip as banner,
 * one scroll region for the page, the phone bottom tab bar. Sub-pages render in `<Outlet />`.
 */
export function PosLayout() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const bp = useBreakpoint();
  const phone = bp === 'phone';
  const user = useAuthStore((s) => s.user);
  const device = useDeviceStore((s) => s.info);
  const online = useSyncStatus((s) => s.online);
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

  const items: NavItem[] = NAV.map((n) => ({
    to: n.to,
    label: t(`pos.nav.${n.key}`),
    icon: n.icon,
    end: 'end' in n ? n.end : undefined,
  }));
  const hideTabs = FOCUSED.some((re) => re.test(pathname));

  const header = phone ? (
    <>
      <Logo size={32} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-base font-bold">{name}</div>
        {device && (
          <bdi dir="ltr" className="text-sm text-white/80">
            {device.code}
          </bdi>
        )}
      </div>
      <SyncPill compact />
      <HelpButton className="border border-white/40 bg-white/15 text-white active:bg-white/30" />
      <LangToggle tone="onPrimary" />
      <button
        type="button"
        aria-label={t('pos.lock')}
        onClick={lock}
        className="grid size-12 shrink-0 place-items-center rounded-2xl border border-white/40 bg-white/15 text-white active:bg-white/30"
      >
        <Icon name="lock" />
      </button>
    </>
  ) : (
    <>
      <Logo size={36} />
      <div className="max-w-40 shrink-0 leading-tight lg:max-w-none lg:whitespace-nowrap">
        <div className="truncate text-lg font-bold">{name}</div>
        <div className="hidden text-sm text-white/80 lg:block">
          {t(`roles.${user?.role ?? 'cashier'}`)}
          {device && (
            <>
              {' · '}
              <bdi dir="ltr">{device.code}</bdi>
            </>
          )}
        </div>
      </div>
      <nav
        className="ms-2 flex min-w-0 flex-1 gap-1 overflow-x-auto lg:ms-4"
        aria-label={t('pos.nav.label')}
      >
        {NAV.map((n) => (
          <NavLink
            key={n.key}
            to={n.to}
            end={'end' in n ? n.end : false}
            className={({ isActive }) =>
              `flex min-h-12 shrink-0 select-none items-center whitespace-nowrap rounded-2xl px-4 text-lg font-medium ${
                isActive ? 'bg-white text-primary' : 'text-white active:bg-white/20'
              }`
            }
          >
            {t(`pos.nav.${n.key}`)}
          </NavLink>
        ))}
      </nav>
      <div className="flex shrink-0 items-center gap-3">
        <SyncPill />
        <HelpButton className="border border-white/40 bg-white/15 text-white active:bg-white/30" />
        <LangToggle tone="onPrimary" />
        <button
          type="button"
          onClick={lock}
          className="min-h-12 shrink-0 rounded-2xl border border-white/40 bg-white/15 px-4 text-lg font-bold text-white active:bg-white/30"
        >
          {t('pos.lock')}
        </button>
      </div>
    </>
  );

  const banner = !online ? (
    <div
      role="status"
      data-testid="offline-banner"
      className="flex min-h-10 items-center gap-2 bg-sand-soft px-4 py-1 text-base text-ink"
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-5 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 3l18 18" />
        <path d="M7 18h10a4 4 0 0 0 1.6-7.67A6 6 0 0 0 9.3 7.3" />
        <path d="M5.5 10.2A4.5 4.5 0 0 0 7 18" />
      </svg>
      <span>{t('pos.offline.banner')}</span>
    </div>
  ) : null;

  return (
    <>
      <AppShell
        tone="primary"
        header={header}
        banner={banner}
        scrollKey={pathname}
        bottomNav={hideTabs ? null : <BottomTabBar items={items} ariaLabel={t('pos.nav.label')} />}
      >
        <Outlet />
      </AppShell>
      <Toaster />
    </>
  );
}
