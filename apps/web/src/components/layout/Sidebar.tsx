import { useId, useState } from 'react';
import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBreakpoint } from '../../lib/breakpoints';
import { Icon, type IconName } from '../ui/icons';

export type NavGroup = 'overview' | 'finance' | 'menu' | 'operations' | 'pinned';

/** Group order in the sidebar and the phone More sheet; `pinned` has no label and sits last. */
export const NAV_GROUPS: readonly NavGroup[] = [
  'overview',
  'finance',
  'menu',
  'operations',
  'pinned',
];

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
  group?: NavGroup;
}

/** Items bucketed by group in NAV_GROUPS order; empty groups are dropped. */
export function groupNav<T extends NavItem>(items: readonly T[]): { id: NavGroup; items: T[] }[] {
  return NAV_GROUPS.map((id) => ({
    id,
    items: items.filter((i) => (i.group ?? 'overview') === id),
  })).filter((g) => g.items.length > 0);
}

const FOCUS =
  'focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none';

/**
 * Back-office navigation for tablet/desktop (null on phone). Expanded 256 px or an 80 px icon rail
 * with tooltips; the choice is remembered per user and per tier (lib/sidebar-pref.ts, called by
 * AdminLayout). Items are grouped; `pinned` (Settings, Help) never scrolls away.
 */
export function Sidebar({
  items,
  ariaLabel,
  expanded,
  onToggle,
}: {
  items: readonly NavItem[];
  ariaLabel: string;
  /** Lifted to AdminLayout so the header brand cell follows the same state. */
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const bp = useBreakpoint();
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
  const groups = groupNav(items);
  const pinned = groups.find((g) => g.id === 'pinned');
  const renderItem = (it: NavItem) => (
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
  );
  const toggleLabel = expanded ? t('shell.collapse') : t('shell.expand');
  return (
    <aside
      data-testid="app-sidebar"
      data-expanded={expanded}
      className={`flex shrink-0 select-none flex-col border-e border-line bg-white py-2 [-webkit-touch-callout:none] motion-safe:transition-[width] ${
        expanded ? 'w-64 px-3' : 'w-20 items-center px-3'
      }`}
    >
      <nav id={navId} aria-label={ariaLabel} className="flex min-h-0 flex-1 flex-col">
        <div
          className={`flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto ${expanded ? '' : 'items-center'}`}
        >
          {groups
            .filter((g) => g.id !== 'pinned')
            .map((g, gi) => (
              <div
                key={g.id}
                role="group"
                aria-labelledby={`${navId}-${g.id}`}
                data-testid={`sidebar-group-${g.id}`}
                className={`flex flex-col ${expanded ? '' : 'items-center'}`}
              >
                {expanded ? (
                  <div
                    id={`${navId}-${g.id}`}
                    className={`px-4 pb-1 text-sm leading-5 font-medium text-ink-soft ${gi === 0 ? 'pt-1' : 'pt-3'}`}
                  >
                    {t(`nav.groups.${g.id}`)}
                  </div>
                ) : (
                  <>
                    <div id={`${navId}-${g.id}`} className="sr-only">
                      {t(`nav.groups.${g.id}`)}
                    </div>
                    {gi > 0 && <div aria-hidden className="mx-auto my-2 h-px w-8 bg-line" />}
                  </>
                )}
                {g.items.map(renderItem)}
              </div>
            ))}
        </div>
        {pinned && (
          <div
            data-testid="sidebar-group-pinned"
            className={`mt-1 flex flex-col border-t border-line pt-1 ${expanded ? '' : 'items-center'}`}
          >
            {pinned.items.map(renderItem)}
          </div>
        )}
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
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={navId}
        aria-label={expanded ? undefined : toggleLabel}
        className={`mt-1 flex min-h-12 items-center rounded-2xl text-base font-medium text-primary active:bg-primary-soft ${FOCUS} ${
          expanded ? 'gap-3 px-4' : 'size-12 justify-center'
        }`}
      >
        <Icon name="chevron" className={`size-6 ${expanded ? '' : 'rotate-180'}`} />
        {expanded && <span>{toggleLabel}</span>}
      </button>
    </aside>
  );
}
