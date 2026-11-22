import type { ReactNode } from 'react';

/** Page empty state (dashed sand card) or `size="compact"` for panels, columns and lists. */
export function EmptyState({
  title,
  body,
  action,
  size = 'page',
  fill = false,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  size?: 'page' | 'compact';
  /** Fill the remaining height of a flex-col card, centred, with muted text. */
  fill?: boolean;
}) {
  const compact = size === 'compact';
  const icon = compact ? 32 : 48;
  return (
    <div
      className={`flex flex-col items-center gap-3 text-center ${
        fill ? 'min-h-40 flex-1 justify-center' : ''
      } ${compact ? 'py-6' : 'rounded-3xl border border-dashed border-sand bg-white px-6 py-12'}`}
    >
      <svg
        aria-hidden
        width={icon}
        height={icon}
        viewBox="0 0 48 48"
        fill="none"
        className="text-sand"
      >
        <circle cx="24" cy="24" r="22" stroke="currentColor" strokeWidth="2.5" />
        <path d="M14 26c2-6 6-9 10-9s8 3 10 9H14Z" fill="currentColor" opacity=".35" />
        <path d="M12 30h24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <h3
        className={
          fill ? 'text-lg text-ink-soft' : `font-bold text-ink ${compact ? 'text-lg' : 'text-xl'}`
        }
      >
        {title}
      </h3>
      {body && <p className="max-w-sm leading-relaxed text-ink-soft">{body}</p>}
      {action}
    </div>
  );
}
