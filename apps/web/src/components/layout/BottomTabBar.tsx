import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBreakpoint } from '../../lib/breakpoints';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/icons';
import type { NavItem } from './Sidebar';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none';
const TAB =
  'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-sm font-medium leading-snug select-none [-webkit-touch-callout:none]';

function TabBody({
  icon,
  label,
  active,
}: {
  icon: NavItem['icon'];
  label: string;
  active: boolean;
}) {
  return (
    <>
      <span
        className={`grid h-8 w-14 place-items-center rounded-full ${active ? 'bg-primary-soft' : ''}`}
      >
        <Icon name={icon} />
      </span>
      <span className="max-w-full truncate">{label}</span>
    </>
  );
}

/**
 * Phone navigation (null on tablet/desktop). 3-5 tabs; `more` adds a last "More" tab that opens a
 * bottom sheet with `more.items` as 56 px rows followed by `more.extra` (language, user, logout).
 */
export function BottomTabBar({
  items,
  ariaLabel,
  more,
}: {
  items: readonly NavItem[];
  ariaLabel: string;
  more?: { items: readonly NavItem[]; extra?: ReactNode } | null;
}) {
  const { t } = useTranslation();
  const bp = useBreakpoint();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  if (bp !== 'phone') return null;

  const matches = (it: NavItem) =>
    it.end ? pathname === it.to : pathname === it.to || pathname.startsWith(`${it.to}/`);
  const moreActive = !!more?.items.some(matches);

  return (
    <>
      <nav
        data-testid="app-tabbar"
        aria-label={ariaLabel}
        className="flex border-t border-line bg-white px-safe pb-safe shadow-bar"
      >
        {items.map((it) => (
          <NavLink
            key={it.to}
            to={it.to}
            end={it.end}
            className={({ isActive }) =>
              `${TAB} ${FOCUS} ${isActive ? 'text-primary' : 'text-ink-soft'}`
            }
          >
            {({ isActive }) => <TabBody icon={it.icon} label={it.label} active={isActive} />}
          </NavLink>
        ))}
        {more && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className={`${TAB} ${FOCUS} ${moreActive ? 'text-primary' : 'text-ink-soft'}`}
          >
            <TabBody icon="more" label={t('shell.more')} active={moreActive} />
          </button>
        )}
      </nav>
      {more && (
        <Dialog open={open} onClose={() => setOpen(false)} title={t('shell.moreTitle')}>
          <ul className="flex flex-col gap-1">
            {more.items.map((it) => (
              <li key={it.to}>
                <button
                  type="button"
                  aria-current={matches(it) ? 'page' : undefined}
                  onClick={() => {
                    setOpen(false);
                    navigate(it.to);
                  }}
                  className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-lg font-medium ${FOCUS} ${
                    matches(it)
                      ? 'bg-primary-soft text-primary-dark'
                      : 'text-ink active:bg-primary-soft'
                  }`}
                >
                  <Icon name={it.icon} />
                  <span className="truncate">{it.label}</span>
                </button>
              </li>
            ))}
          </ul>
          {more.extra && <div className="mt-4 border-t border-line pt-4">{more.extra}</div>}
        </Dialog>
      )}
    </>
  );
}
