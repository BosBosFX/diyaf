import type { ReactNode } from 'react';

const tones = {
  danger: 'bg-danger/10 text-danger',
  warn: 'bg-sand-soft text-ink',
  info: 'bg-primary-soft text-primary-dark',
} as const;

export function Alert({
  tone = 'danger',
  children,
  action,
}: {
  tone?: keyof typeof tones;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-base ${tones[tone]}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
