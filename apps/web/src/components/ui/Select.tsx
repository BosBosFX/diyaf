import type { ReactNode, SelectHTMLAttributes } from 'react';
import { FormField, controlClassFor, describedBy } from './FormField';

export function Select({
  id,
  label,
  error,
  hint,
  wrapperClassName,
  className = '',
  children,
  ...rest
}: {
  id: string;
  label: string;
  error?: string | null;
  hint?: string;
  wrapperClassName?: string;
  children: ReactNode;
} & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <FormField id={id} label={label} error={error} hint={hint} className={wrapperClassName}>
      <select
        id={id}
        className={`${controlClassFor({ error })} ${className}`}
        {...describedBy(id, error, hint)}
        {...rest}
      >
        {children}
      </select>
    </FormField>
  );
}
