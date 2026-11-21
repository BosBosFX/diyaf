import { useId, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBreakpoint } from '../../lib/breakpoints';
import { useSidebarState } from '../../lib/sidebar-pref';
import { Icon, type IconName } from '../ui/icons';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

const FOCUS =
  'focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none';

/**
 * Back-office navigation for tablet/desktop (null on phone). Expanded 256 px or an 80 px icon rail
 * with tooltips; the choice is remembered per user and per tier (lib/sidebar-pref.ts).
 */
export function Sidebar({
  items,
  ariaLabel,
  viewerId,
  brand,
}: {
  items: readonly NavItem[];
  ariaLabel: string;
  viewerId: string | null;
  brand?: ReactNode;
}) {
  const { t } = useTranslation();
  const bp = useBreakpoint();
  const { expanded, toggle } = useSidebarState(viewerId);
  const navId = useId();
  // Rail tooltip: fixed-positioned so the scrolling nav box never clips it.
  const [tip, setTip] = useState<{ label: string; top: number; start: number } | null>(null);
  if (bp === 'phone') return null;
  const showTip = (el: HTMLElement, label: string) => {
    const r = el.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    setTip({
      label,
      top: r.top + r.height / 2,
      start: (rtl ? window.innerWidth - r.left : r.right) + 8,
    });
  };
  const toggleLabel = expanded ? t('shell.collapse') : t('shell.expand');
  return (
    <aside
      data-testid="app-sidebar"
      data-expanded={expanded}
      className={`flex shrink-0 select-none flex-col border-e border-line bg-white py-3 [-webkit-touch-callout:none] motion-safe:transition-[width] ${
        expanded ? 'w-64 px-3' : 'w-20 items-center px-3'
      }`}
    >
      {brand && (
        <div className={`mb-3 flex min-h-12 items-center ${expanded ? 'px-1' : 'justify-center'}`}>
          {brand}
        </div>
      )}
      <nav
        id={navId}
        aria-label={ariaLabel}
        className={`flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto ${expanded ? '' : 'items-center'}`}
      >
        {items.map((it) => (
          <NavLink
            key={it.to}
            to={it.to}
            end={it.end}
            aria-label={expanded ? undefined : it.label}
            onMouseEnter={expanded ? undefined : (e) => showTip(e.currentTarget, it.label)}
            onFocus={expanded ? undefined : (e) => showTip(e.currentTarget, it.label)}
            onMouseLeave={() => setTip(null)}
            onBlur={() => setTip(null)}
            className={({ isActive }) =>
              `group relative flex min-h-12 items-center rounded-2xl text-base font-medium ${FOCUS} ${
                expanded ? 'gap-3 px-4' : 'size-12 justify-center'
              } ${isActive ? 'bg-primary text-white' : 'text-ink active:bg-primary-soft'}`
            }
          >
            <Icon name={it.icon} />
            {expanded && <span className="truncate">{it.label}</span>}
          </NavLink>
        ))}
      </nav>
      {!expanded && tip && (
        <span
          role="tooltip"
          style={{ top: tip.top, insetInlineStart: tip.start }}
          className="pointer-events-none fixed z-30 -translate-y-1/2 rounded-xl bg-ink px-3 py-2 text-sm whitespace-nowrap text-white shadow-lg"
        >
          {tip.label}
        </span>
      )}
      <button
        type="button"
        onClick={toggle}
        aria-expanded={expanded}
        aria-controls={navId}
        aria-label={expanded ? undefined : toggleLabel}
        className={`mt-2 flex min-h-12 items-center rounded-2xl text-base font-medium text-primary active:bg-primary-soft ${FOCUS} ${
          expanded ? 'gap-3 px-4' : 'size-12 justify-center'
        }`}
      >
        <Icon name="chevron" className={`size-6 ${expanded ? '' : 'rotate-180'}`} />
        {expanded && <span>{toggleLabel}</span>}
      </button>
    </aside>
  );
}
