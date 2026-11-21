import type { ReactNode } from 'react';

const tones = {
  danger: 'bg-danger-soft text-danger',
  warn: 'bg-sand-soft text-ink',
  info: 'bg-primary-soft text-primary-dark',
} as const;

function AlertIcon({ tone }: { tone: keyof typeof tones }) {
  return (
    <svg
      aria-hidden
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="9" />
      {tone === 'info' ? <path d="M12 11v5M12 8h.01" /> : <path d="M12 7.5v5.5M12 16.5h.01" />}
    </svg>
  );
}

/** Inline alert: put it next to the action that caused it (DESIGN-SPEC 5.10). */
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
      <AlertIcon tone={tone} />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
