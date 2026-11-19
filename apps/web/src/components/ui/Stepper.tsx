/** Touch +/− stepper (48 px targets). */
export function Stepper({
  value,
  min = 1,
  max,
  onChange,
  label,
  decLabel,
  incLabel,
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (next: number) => void;
  label?: string;
  decLabel: string;
  incLabel: string;
}) {
  const btn =
    'grid size-12 place-items-center rounded-2xl bg-primary-soft text-2xl font-bold text-primary-dark active:bg-primary/20 disabled:opacity-40';
  return (
    <div className="inline-flex items-center gap-1" role="group" aria-label={label}>
      <button
        type="button"
        aria-label={decLabel}
        className={btn}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <bdi
        dir="ltr"
        className="min-w-10 text-center text-xl font-bold tabular-nums"
        data-testid="stepper-value"
      >
        {value}
      </bdi>
      <button
        type="button"
        aria-label={incLabel}
        className={btn}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}
