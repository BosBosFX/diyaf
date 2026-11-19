import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Logo } from '../Logo';
import { LangToggle } from '../LangToggle';
import { Button } from '../ui/Button';
import { Toaster } from '../ui/Toaster';
import { useAuthStore } from '../../stores/auth-store';
import { logout } from '../../lib/session';
import type { Role } from '../../lib/types';

const ALL: readonly Role[] = ['owner', 'admin', 'manager'];
const OWNER_ADMIN: readonly Role[] = ['owner', 'admin'];

const NAV: readonly { to: string; key: string; end?: boolean; roles: readonly Role[] }[] = [
  { to: '/admin', key: 'dashboard', end: true, roles: ALL },
  { to: '/admin/reports', key: 'reports', roles: ALL },
  { to: '/admin/expenses', key: 'expenses', roles: ALL },
  { to: '/admin/menu', key: 'menu', roles: OWNER_ADMIN },
  { to: '/admin/modifiers', key: 'modifiers', roles: OWNER_ADMIN },
  { to: '/admin/stations', key: 'stations', roles: OWNER_ADMIN },
  { to: '/admin/tables', key: 'tables', roles: OWNER_ADMIN },
  { to: '/admin/staff', key: 'staff', roles: OWNER_ADMIN },
  { to: '/admin/devices', key: 'devices', roles: OWNER_ADMIN },
  { to: '/admin/settings', key: 'settings', roles: OWNER_ADMIN },
];

export function AdminLayout() {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const name = user ? (i18n.language === 'ar' ? user.nameAr : user.nameEn) : '';

  return (
    <div className="flex min-h-dvh bg-ivory">
      <aside
        className={`fixed inset-y-0 start-0 z-30 w-64 shrink-0 border-e border-line bg-white p-4 transition-transform md:static md:translate-x-0 ${
          open ? 'translate-x-0' : 'max-md:ltr:-translate-x-full max-md:rtl:translate-x-full'
        }`}
      >
        <div className="mb-6 flex items-center gap-3 px-2">
          <Logo size={44} />
          <span className="text-2xl font-bold text-primary">{t('app.name')}</span>
        </div>
        <nav className="flex flex-col gap-1">
          {NAV.filter((n) => user && n.roles.includes(user.role)).map((n) => (
            <NavLink
              key={n.key}
              to={n.to}
              end={n.end ?? false}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex min-h-12 items-center rounded-2xl px-4 text-lg ${
                  isActive ? 'bg-primary text-white' : 'text-ink active:bg-primary-soft'
                }`
              }
            >
              {t(`nav.${n.key}`)}
            </NavLink>
          ))}
        </nav>
      </aside>
      {open && (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          className="fixed inset-0 z-20 bg-ink/40 md:hidden"
          onClick={() => setOpen(false)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 items-center gap-3 border-b border-line bg-white px-4">
          <button
            type="button"
            aria-label={t('common.menuOpen')}
            onClick={() => setOpen(true)}
            className="min-h-12 min-w-12 rounded-2xl text-2xl md:hidden"
          >
            ☰
          </button>
          <div className="flex-1" />
          <LangToggle />
          <div className="flex items-center gap-3" aria-label={t('common.userMenu')}>
            <div className="text-end leading-tight">
              <div className="font-medium">{name}</div>
              {user && <div className="text-sm text-ink-soft">{t(`roles.${user.role}`)}</div>}
            </div>
            <Button variant="secondary" onClick={() => void logout()}>
              {t('common.logout')}
            </Button>
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
      <Toaster />
    </div>
  );
}
