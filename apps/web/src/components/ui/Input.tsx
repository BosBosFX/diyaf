import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { FormField, controlClass, describedBy } from './FormField';

interface Common {
  id: string;
  label: string;
  error?: string | null;
  hint?: string;
  wrapperClassName?: string;
}

export function Input({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  className = '',
  ...rest
}: Common & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <FormField id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      <input
        id={id}
        className={`${controlClass} ${error ? 'border-danger' : 'border-line'} ${
          rest.dir === 'ltr' ? 'rtl:text-end' : ''
        } ${className}`}
        {...describedBy(id, error, hint)}
        {...rest}
      />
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
  ...rest
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <FormField id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      <textarea
        id={id}
        rows={3}
        className={`${controlClass} py-3 ${error ? 'border-danger' : 'border-line'} ${
          rest.dir === 'ltr' ? 'rtl:text-end' : ''
        } ${className}`}
        {...describedBy(id, error, hint)}
        {...rest}
      />
    </FormField>
  );
}
