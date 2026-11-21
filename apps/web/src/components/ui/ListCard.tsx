import type { ReactNode } from 'react';

/** Phone replacement for a wide table row list. */
export function ListCards({ ariaLabel, children }: { ariaLabel: string; children: ReactNode }) {
  return (
    <ul aria-label={ariaLabel} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {children}
    </ul>
  );
}

export function ListCard({
  title,
  subtitle,
  media,
  trailing,
  badges,
  actions,
  onClick,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** 56 px at the inline-start. */
  media?: ReactNode;
  /** Amount or badge at the inline-end. */
  trailing?: ReactNode;
  badges?: ReactNode;
  /** Always visible, at least 48 px, wraps. */
  actions?: ReactNode;
  onClick?: () => void;
}) {
  const main = (
    <>
      {media && <div className="size-14 shrink-0 overflow-hidden rounded-2xl">{media}</div>}
      <div className="min-w-0 flex-1 text-start">
        <div className="truncate text-lg font-bold leading-snug text-ink">{title}</div>
        {subtitle && <div className="truncate text-sm text-ink-soft">{subtitle}</div>}
        {badges && <div className="mt-1 flex flex-wrap gap-2">{badges}</div>}
      </div>
      {trailing && <div className="shrink-0 text-lg font-bold text-primary">{trailing}</div>}
    </>
  );
  return (
    <li className="min-w-0 rounded-3xl border border-line bg-white p-4">
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft"
        >
          {main}
        </button>
      ) : (
        <div className="flex min-h-14 items-center gap-3">{main}</div>
      )}
      {actions && <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
    </li>
  );
}
