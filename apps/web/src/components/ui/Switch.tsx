/** Touch-sized toggle. The whole row is the tap target (48px high). */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  id,
  hideLabel = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
  hideLabel?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={hideLabel ? label : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex min-h-12 items-center gap-3 rounded-2xl text-lg text-ink disabled:opacity-50"
    >
      <span
        aria-hidden
        className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-line'}`}
      >
        <span
          className={`absolute start-1 top-1 size-6 rounded-full bg-white shadow transition-transform ${
            checked ? 'ltr:translate-x-6 rtl:-translate-x-6' : ''
          }`}
        />
      </span>
      {!hideLabel && <span>{label}</span>}
    </button>
  );
}
