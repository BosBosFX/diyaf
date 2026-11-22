import { useMemo } from 'react';
import { Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Logo } from '../Logo';
import { LangToggle } from '../LangToggle';
import { Button } from '../ui/Button';
import { Toaster } from '../ui/Toaster';
import { InstallBanner } from '../install/InstallBanner';
import { InstallMenuItem } from '../install/InstallMenuItem';
import { useBreakpoint } from '../../lib/breakpoints';
import { useAuthStore } from '../../stores/auth-store';
import { logout } from '../../lib/session';
import type { Role } from '../../lib/types';
import { AppShell } from './AppShell';
import { BottomTabBar } from './BottomTabBar';
import { BranchSwitcher } from './BranchSwitcher';
import { Sidebar, type NavItem } from './Sidebar';

const ALL: readonly Role[] = ['owner', 'admin', 'manager'];
const OWNER_ADMIN: readonly Role[] = ['owner', 'admin'];

/** `tab`: one of the phone tab-bar destinations (the rest go in the More sheet). */
const NAV: readonly {
  to: string;
  key: string;
  icon: NavItem['icon'];
  end?: boolean;
  roles: readonly Role[];
  tab?: boolean;
  /** Short label key under `nav.` for the phone tab bar. */
  tabKey?: string;
  /** Hidden from branch-bound users (tenant-level resources, ARCHITECTURE §19.7). */
  tenantOnly?: boolean;
}[] = [
  { to: '/admin', key: 'dashboard', icon: 'dashboard', end: true, roles: ALL, tab: true },
  { to: '/admin/reports', key: 'reports', icon: 'reports', roles: ALL, tab: true },
  { to: '/admin/expenses', key: 'expenses', icon: 'expenses', roles: ALL, tab: true },
  // M14 (#161): owner/admin enter or correct the branch's opening balances.
  { to: '/admin/opening-balances', key: 'openingBalances', icon: 'reports', roles: OWNER_ADMIN },
  {
    to: '/admin/menu',
    key: 'menu',
    icon: 'menu',
    roles: OWNER_ADMIN,
    tab: true,
    tabKey: 'tabMenu',
  },
  {
    to: '/admin/modifiers',
    key: 'modifiers',
    icon: 'modifiers',
    roles: OWNER_ADMIN,
    tenantOnly: true,
  },
  {
    to: '/admin/stations',
    key: 'stations',
    icon: 'stations',
    roles: OWNER_ADMIN,
    tenantOnly: true,
  },
  { to: '/admin/tables', key: 'tables', icon: 'tables', roles: OWNER_ADMIN },
  { to: '/admin/staff', key: 'staff', icon: 'staff', roles: OWNER_ADMIN },
  { to: '/admin/devices', key: 'devices', icon: 'devices', roles: OWNER_ADMIN },
  { to: '/admin/branches', key: 'branches', icon: 'branches', roles: OWNER_ADMIN },
  {
    to: '/admin/settings',
    key: 'settings',
    icon: 'settings',
    roles: OWNER_ADMIN,
    tenantOnly: true,
  },
  { to: '/help', key: 'help', icon: 'help', roles: ALL },
];

export function AdminLayout() {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const bp = useBreakpoint();
  const { pathname } = useLocation();
  const name = user ? (i18n.language === 'ar' ? user.nameAr : user.nameEn) : '';

  const items = useMemo(
    () =>
      NAV.filter(
        (n) => user && n.roles.includes(user.role) && !(n.tenantOnly && user.branchId),
      ).map((n) => ({
        ...n,
        label: t(`nav.${n.key}`),
        tabLabel: t(`nav.${n.tabKey ?? n.key}`),
      })),
    [user, t],
  );
  const tabs = items.filter((n) => n.tab).map((n) => ({ ...n, label: n.tabLabel }));
  const rest = items.filter((n) => !n.tab);
  const active = items.find((n) =>
    n.end ? pathname === n.to : pathname === n.to || pathname.startsWith(`${n.to}/`),
  );

  const userBlock = (
    <div className="text-end leading-tight">
      <div className="font-medium">{name}</div>
      {user && <div className="text-sm text-ink-soft">{t(`roles.${user.role}`)}</div>}
    </div>
  );

  const header =
    bp === 'phone' ? (
      <>
        <Logo size={32} />
        <div className="min-w-0 flex-1 truncate text-lg font-bold text-ink">{active?.label}</div>
        <BranchSwitcher />
        <LangToggle />
      </>
    ) : (
      <>
        <span className="text-2xl font-bold text-primary">{t('app.name')}</span>
        <div className="flex-1" />
        <BranchSwitcher />
        <LangToggle />
        <div className="flex items-center gap-3" aria-label={t('common.userMenu')}>
          <InstallMenuItem variant="header" />
          {userBlock}
          <Button variant="outline" onClick={() => void logout()}>
            {t('common.logout')}
          </Button>
        </div>
      </>
    );

  return (
    <>
      <AppShell
        tone="white"
        scrollKey={pathname}
        header={header}
        sidebar={
          <Sidebar
            items={items}
            ariaLabel={t('shell.navLabel')}
            viewerId={user?.id ?? null}
            brand={<Logo size={44} />}
          />
        }
        bottomNav={
          <BottomTabBar
            items={tabs}
            ariaLabel={t('shell.navLabel')}
            more={{
              items: rest,
              extra: (close) => (
                <div className="flex flex-col gap-4">
                  <InstallMenuItem variant="row" onActivate={close} />
                  <div className="flex items-center justify-between gap-3">
                    {userBlock}
                    <LangToggle />
                  </div>
                  <Button
                    variant="outline"
                    size="lg"
                    className="w-full"
                    onClick={() => void logout()}
                  >
                    {t('common.logout')}
                  </Button>
                </div>
              ),
            }}
          />
        }
      >
        <div className="page-pad">
          <div className="mx-auto w-full max-w-6xl min-w-0">
            <InstallBanner surface="backoffice" />
            <Outlet />
          </div>
        </div>
      </AppShell>
      <Toaster />
    </>
  );
}
