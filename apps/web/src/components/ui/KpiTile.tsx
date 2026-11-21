import type { ReactNode } from 'react';
import { useMoneyDisplay } from '../../lib/money-display';

/**
 * Summary tile (M11 spec 1). Use in `grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4`: every tile
 * has the same width and value size; the hint is pinned to the card bottom.
 */
export function KpiTile({
  label,
  hint,
  children,
  'data-testid': testId,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  'data-testid'?: string;
}) {
  const text = useMoneyDisplay() === 'text';
  return (
    <div
      data-testid={testId}
      className="flex min-w-0 flex-col rounded-3xl border border-line bg-white p-4 sm:p-5"
    >
      <div className="line-clamp-2 text-sm leading-snug text-ink-soft sm:text-base">{label}</div>
      <div
        className={`mt-1 leading-snug font-bold whitespace-nowrap text-primary tabular-nums ${
          text ? 'text-lg sm:text-3xl' : 'text-xl sm:text-3xl'
        } lg:text-2xl xl:text-3xl`}
      >
        {children}
      </div>
      {hint && <div className="mt-auto pt-1 text-sm leading-snug text-ink-soft">{hint}</div>}
    </div>
  );
}
