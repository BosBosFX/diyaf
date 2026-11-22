import type { ReactNode } from 'react';

/** Label + control + hint/error. Controls pass their own id and aria props. */
export function FormField({
  id,
  label,
  error,
  hint,
  children,
  className = '',
  counter,
}: {
  id: string;
  label: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
  className?: string;
  /** Rendered at the inline-end of the hint/error row (Textarea character counter). */
  counter?: ReactNode;
}) {
  const gap = counter ? '' : 'mt-1';
  const message = (
    <>
      {hint && !error && (
        <p id={`${id}-hint`} className={`${gap} text-sm text-ink-soft`}>
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-err`}
          role="alert"
          className={`${gap} flex items-start gap-1 text-sm text-danger`}
        >
          <svg
            aria-hidden
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="mt-0.5 shrink-0"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5M12 16.5h.01" />
          </svg>
          <span>{error}</span>
        </p>
      )}
    </>
  );
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-base font-medium text-ink">
        {label}
      </label>
      {children}
      {counter ? (
        <div className="mt-1 flex items-start gap-3">
          <div className="min-w-0 flex-1">{message}</div>
          {counter}
        </div>
      ) : (
        message
      )}
    </div>
  );
}

const controlBase =
  'min-h-12 rounded-2xl border bg-white px-4 text-lg text-ink outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/30 disabled:border-line disabled:bg-ivory disabled:text-ink-soft';

/** Control classes: stronger border (3:1 on white), danger border on error, optional narrow width. */
export function controlClassFor(opts: { error?: string | null; width?: 'full' | 'xs' } = {}) {
  return `${controlBase} ${opts.width === 'xs' ? 'w-32' : 'w-full'} ${
    opts.error ? 'border-danger' : 'border-line-strong'
  }`;
}

export const controlClass = controlClassFor();

export function describedBy(id: string, error?: string | null, hint?: string) {
  return {
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-err` : hint ? `${id}-hint` : undefined,
  } as const;
}
