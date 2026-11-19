import type { ReactNode } from 'react';

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-sand bg-white px-6 py-12 text-center">
      <svg aria-hidden width="48" height="48" viewBox="0 0 48 48" fill="none" className="text-sand">
        <circle cx="24" cy="24" r="22" stroke="currentColor" strokeWidth="2.5" />
        <path d="M14 26c2-6 6-9 10-9s8 3 10 9H14Z" fill="currentColor" opacity=".35" />
        <path d="M12 30h24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <h3 className="text-xl font-bold text-ink">{title}</h3>
      {body && <p className="max-w-sm text-ink-soft">{body}</p>}
      {action}
    </div>
  );
}
