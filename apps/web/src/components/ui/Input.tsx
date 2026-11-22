import {
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeDigits, type DigitKind } from '../../lib/digits';
import { FormField, controlClassFor, describedBy } from './FormField';

interface Common {
  id: string;
  label: string;
  error?: string | null;
  hint?: string;
  wrapperClassName?: string;
}

/**
 * `normalize` rewrites typed/pasted text in place (Arabic-Indic digits, spaces, dashes) before the
 * caller's onChange, and applies `maxDigits` after normalising instead of the DOM `maxLength`.
 */
export function Input({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  className = '',
  normalize,
  maxDigits,
  suffix,
  width = 'full',
  onChange,
  maxLength,
  ...rest
}: Common &
  InputHTMLAttributes<HTMLInputElement> & {
    normalize?: DigitKind;
    maxDigits?: number;
    suffix?: ReactNode;
    width?: 'full' | 'xs';
  }) {
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (normalize) {
      const el = e.target;
      const raw = el.value;
      const next = normalizeDigits(raw, normalize, maxDigits);
      if (next !== raw) {
        const caret = el.selectionStart ?? raw.length;
        const kept = normalizeDigits(raw.slice(0, caret), normalize, maxDigits).length;
        el.value = next;
        try {
          el.setSelectionRange(kept, kept);
        } catch {
          /* type without selection support */
        }
      }
    }
    onChange?.(e);
  };

  const input = (
    <input
      id={id}
      className={`${controlClassFor({ error, width })} ${rest.dir === 'ltr' ? 'rtl:text-end' : ''} ${
        suffix ? 'pe-12' : ''
      } ${className}`}
      {...describedBy(id, error, hint)}
      {...rest}
      maxLength={normalize ? undefined : maxLength}
      onChange={handleChange}
    />
  );
  return (
    <FormField id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      {suffix ? (
        <div className={`relative ${width === 'xs' ? 'w-32' : ''}`}>
          {input}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 end-4 flex items-center text-base text-ink-soft"
          >
            {suffix}
          </span>
        </div>
      ) : (
        input
      )}
    </FormField>
  );
}

export function Textarea({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  className = '',
  rows = 3,
  ...rest
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { t } = useTranslation();
  const counterId = `${id}-count`;
  const max = rest.maxLength;
  const len = String(rest.value ?? rest.defaultValue ?? '').length;
  const base = describedBy(id, error, hint);
  const describedByIds =
    [base['aria-describedby'], max !== undefined ? counterId : undefined]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <FormField
      id={id}
      label={label}
      error={error}
      hint={hint}
      className={wrapperClassName}
      counter={
        max !== undefined ? (
          <p
            id={counterId}
            className={`relative ms-auto shrink-0 text-sm tabular-nums ${
              len >= max ? 'font-medium text-ink' : 'text-ink-soft'
            }`}
          >
            <span className="sr-only">{t('form.counterLabel', { count: len, max })} </span>
            <bdi dir="ltr" aria-hidden>
              {len}/{max}
            </bdi>
          </p>
        ) : undefined
      }
    >
      <textarea
        id={id}
        rows={rows}
        className={`${controlClassFor({ error })} py-3 ${rest.dir === 'ltr' ? 'rtl:text-end' : ''} ${className}`}
        aria-invalid={base['aria-invalid']}
        aria-describedby={describedByIds}
        {...rest}
      />
    </FormField>
  );
}
