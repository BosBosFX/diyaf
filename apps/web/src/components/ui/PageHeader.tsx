import type { ReactNode } from 'react';
import { useBreakpoint } from '../../lib/breakpoints';
import { PrimaryAction } from './Fab';
import { Icon } from './icons';

export function PageHeader({
  title,
  subtitle,
  actions,
  primaryAction,
  scopeNote,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  /** Shown under the subtitle on tenant-wide pages (e.g. settings with 2+ branches). */
  scopeNote?: string;
  /** The page's create action: header button on tablet/desktop, FAB on phones. */
  primaryAction?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    hideOnPhone?: boolean;
  };
}) {
  const phone = useBreakpoint() === 'phone';
  const inHeader = !!actions || (!!primaryAction && !phone);
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-56">
        <h1 className="text-2xl font-bold text-primary [overflow-wrap:anywhere] md:text-3xl">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-ink-soft">{subtitle}</p>}
        {scopeNote && (
          <p
            data-testid="scope-note"
            className="mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-sand-soft px-3 text-sm font-medium text-ink"
          >
            <Icon name="branches" className="size-4 text-primary" /> {scopeNote}
          </p>
        )}
      </div>
      {primaryAction && phone && <PrimaryAction {...primaryAction} />}
      {inHeader && (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3 max-sm:w-full max-sm:[&>*]:min-w-0 max-sm:[&>button]:flex-1">
          {actions}
          {primaryAction && !phone && <PrimaryAction {...primaryAction} />}
        </div>
      )}
    </div>
  );
}

/** White rounded surface used for form sections and lists. */
export function Card({
  title,
  children,
  className = '',
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-3xl border border-line bg-white p-5 sm:p-6 ${className}`}>
      {title && <h2 className="mb-4 text-xl font-bold text-ink">{title}</h2>}
      {children}
    </section>
  );
}

/** Count badge for tabs and columns (DESIGN-SPEC 5.7). `onPrimary` = on a selected (green) tab. */
export function CountBadge({ count, onPrimary = false }: { count: number; onPrimary?: boolean }) {
  return (
    <span
      className={`inline-grid h-7 min-w-7 place-items-center rounded-full px-2 text-base font-bold tabular-nums ${
        onPrimary ? 'bg-white/20 text-white' : 'bg-ivory text-ink'
      }`}
    >
      {count}
    </span>
  );
}

/** Segmented control. Labels never wrap; give it its own row if it does not fit (P1-04). */
export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
  fullWidth = false,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: { id: T; label: string; count?: number }[];
  label: string;
  fullWidth?: boolean;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`inline-flex max-w-full overflow-x-auto rounded-2xl border border-line bg-ivory p-1 ${fullWidth ? 'w-full' : ''}`}
    >
      {tabs.map((tb) => (
        <button
          key={tb.id}
          type="button"
          role="tab"
          aria-selected={value === tb.id}
          onClick={() => onChange(tb.id)}
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-base font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none ${
            fullWidth ? 'flex-1' : ''
          } ${value === tb.id ? 'bg-primary text-white' : 'bg-transparent text-ink active:bg-primary-soft'}`}
        >
          {tb.label}
          {tb.count !== undefined && <CountBadge count={tb.count} onPrimary={value === tb.id} />}
        </button>
      ))}
    </div>
  );
}
