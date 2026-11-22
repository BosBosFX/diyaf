import type { InputHTMLAttributes } from 'react';

export function Field({
  label,
  id,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; id: string }) {
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1 block text-base font-medium text-ink">{label}</span>
      <input
        id={id}
        className="min-h-12 w-full rounded-2xl border border-line-strong bg-white px-4 text-lg text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
        {...rest}
      />
    </label>
  );
}
