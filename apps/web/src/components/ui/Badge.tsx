import type { ReactNode } from 'react';

export type BadgeTone = 'green' | 'sand' | 'gray' | 'danger';

const tones: Record<BadgeTone, string> = {
  green: 'bg-primary-soft text-primary-dark',
  sand: 'bg-sand-soft text-ink',
  gray: 'bg-line/70 text-ink-soft',
  danger: 'bg-danger-soft text-danger',
};

export function Badge({ tone = 'gray', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
