import { useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Logo } from '../Logo';
import { Toaster } from '../ui/Toaster';
import { InstallBanner } from '../install/InstallBanner';
import { UnsavedGuardHost } from '../form/unsaved-guard';
import { useSidebarState } from '../../lib/sidebar-pref';
import { useBreakpoint } from '../../lib/breakpoints';
import { useAuthStore } from '../../stores/auth-store';
import type { Role } from '../../lib/types';
import { AppShell } from './AppShell';
import { BottomTabBar } from './BottomTabBar';
import { BranchSwitcher } from './BranchSwitcher';
import { Sidebar, type NavGroup, type NavItem } from './Sidebar';
import { HeaderBrand } from './HeaderBrand';
import { UserMenu } from './UserMenu';
import { ActionBarSlotContext } from './action-bar-slot';
import { AssistantLauncher } from '../../features/assistant/AssistantLauncher';
import { AssistantPanel } from '../../features/assistant/AssistantPanel';

const ALL: readonly Role[] = ['owner', 'admin', 'manager'];
const OWNER_ADMIN: readonly Role[] = ['owner', 'admin'];

/** `tab`: one of the phone tab-bar destinations (the rest go in the More sheet). */
const NAV: readonly {
  to: string;
  key: string;
  icon: NavItem['icon'];
  end?: boolean;
  group: NavGroup;
  roles: readonly Role[];
  tab?: boolean;
  /** Short label key under `nav.` for the phone tab bar. */
  tabKey?: string;
  /** Hidden from branch-bound users (tenant-level resources, ARCHITECTURE §19.7). */
  tenantOnly?: boolean;
}[] = [
  {
    to: '/admin',
    key: 'dashboard',
    icon: 'dashboard',
    end: true,
    group: 'overview',
    roles: ALL,
    tab: true,
  },
  {
    to: '/admin/reports',
    key: 'reports',
    icon: 'reports',
    group: 'overview',
    roles: ALL,
    tab: true,
  },
  {
    to: '/admin/expenses',
    key: 'expenses',
    icon: 'expenses',
    group: 'finance',
    roles: ALL,
    tab: true,
  },
  // M14 (#161): owner/admin enter or correct the branch's opening balances.
  {
    to: '/admin/opening-balances',
    key: 'openingBalances',
    icon: 'openingBalances',
    group: 'finance',
    roles: OWNER_ADMIN,
  },
  {
    to: '/admin/menu',
    key: 'menu',
    icon: 'menu',
    group: 'menu',
    roles: OWNER_ADMIN,
    tab: true,
    tabKey: 'tabMenu',
  },
  {
    to: '/admin/modifiers',
    key: 'modifiers',
    icon: 'modifiers',
    group: 'menu',
    roles: OWNER_ADMIN,
    tenantOnly: true,
  },
  {
    to: '/admin/stations',
    key: 'stations',
    icon: 'stations',
    group: 'operations',
    roles: OWNER_ADMIN,
    tenantOnly: true,
  },
  { to: '/admin/tables', key: 'tables', icon: 'tables', group: 'operations', roles: OWNER_ADMIN },
  { to: '/admin/staff', key: 'staff', icon: 'staff', group: 'operations', roles: OWNER_ADMIN },
  {
    to: '/admin/devices',
    key: 'devices',
    icon: 'devices',
    group: 'operations',
    roles: OWNER_ADMIN,
  },
  {
    to: '/admin/branches',
    key: 'branches',
    icon: 'branches',
    group: 'operations',
    roles: OWNER_ADMIN,
  },
  {
    to: '/admin/settings',
    key: 'settings',
    icon: 'settings',
    group: 'pinned',
    roles: OWNER_ADMIN,
    tenantOnly: true,
  },
  { to: '/help', key: 'help', icon: 'help', group: 'pinned', roles: ALL },
];

export function AdminLayout() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const bp = useBreakpoint();
  const { pathname } = useLocation();
  const { expanded, toggle } = useSidebarState(user?.id ?? null);
  const [slotEl, setSlotEl] = useState<HTMLElement | null>(null);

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

  const header =
    bp === 'phone' ? (
      <>
        <Logo size={32} />
        <div className="min-w-0 flex-1 truncate text-lg font-bold text-ink">{active?.label}</div>
        <AssistantLauncher />
        <BranchSwitcher />
        <UserMenu />
      </>
    ) : (
      <>
        <div className="flex-1" />
        <AssistantLauncher />
        <BranchSwitcher />
        <UserMenu />
      </>
    );

  return (
    <>
      <AppShell
        tone="white"
        scrollKey={pathname}
        header={header}
        headerStart={<HeaderBrand expanded={expanded} />}
        sidebar={
          <Sidebar
            items={items}
            ariaLabel={t('shell.navLabel')}
            expanded={expanded}
            onToggle={toggle}
          />
        }
        bottomNav={
          <BottomTabBar items={tabs} ariaLabel={t('shell.navLabel')} more={{ items: rest }} />
        }
      >
        <ActionBarSlotContext.Provider value={slotEl}>
          <div className="flex min-h-full flex-col">
            <div className="page-pad flex-1">
              <div className="w-full max-w-6xl min-w-0">
                <InstallBanner surface="backoffice" />
                <Outlet />
              </div>
            </div>
            <div
              ref={setSlotEl}
              data-testid="action-bar-slot"
              className="sticky bottom-0 z-10 empty:hidden"
            />
          </div>
        </ActionBarSlotContext.Provider>
        <UnsavedGuardHost />
      </AppShell>
      <AssistantPanel />
      <Toaster />
    </>
  );
}
