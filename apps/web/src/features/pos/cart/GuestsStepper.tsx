import { MAX_GUESTS } from '@diyaf/shared';

/** Dine-in guests: label, then a 48 px stepper. 0 (unset) shows as an em dash (P2-07). */
export function GuestsStepper({
  value,
  label,
  decLabel,
  incLabel,
  onChange,
}: {
  value: number | null;
  label: string;
  decLabel: string;
  incLabel: string;
  onChange: (next: number | null) => void;
}) {
  const n = value ?? 0;
  const btn =
    'grid size-12 place-items-center rounded-2xl bg-primary-soft text-2xl font-bold text-primary-dark active:bg-primary/20 disabled:opacity-40';
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label={label}>
      <span className="me-1 text-sm text-ink-soft">{label}</span>
      <button
        type="button"
        aria-label={decLabel}
        className={btn}
        disabled={n <= 0}
        onClick={() => onChange(n - 1 <= 0 ? null : n - 1)}
      >
        −
      </button>
      <bdi
        dir="ltr"
        className="min-w-8 text-center text-xl font-bold tabular-nums"
        data-testid="guests-value"
      >
        {n === 0 ? '—' : n}
      </bdi>
      <button
        type="button"
        aria-label={incLabel}
        className={btn}
        disabled={n >= MAX_GUESTS}
        onClick={() => onChange(n + 1)}
      >
        +
      </button>
    </div>
  );
}
