import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant =
  'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'danger-outline' | 'danger-ghost';
export type ButtonSize = 'md' | 'lg' | 'xl';

const styles: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-white active:bg-primary-dark',
  secondary: 'bg-sand-soft text-ink active:bg-sand',
  outline: 'border border-line bg-white text-primary active:bg-primary-soft',
  ghost: 'bg-transparent text-primary active:bg-primary-soft',
  danger: 'bg-danger text-white active:opacity-90',
  'danger-outline': 'border border-danger/40 bg-white text-danger active:bg-danger-soft',
  'danger-ghost': 'bg-transparent text-danger active:bg-danger-soft',
};

const sizes: Record<ButtonSize, string> = {
  md: 'min-h-12 px-6 text-lg',
  lg: 'min-h-14 px-6 text-xl font-bold',
  xl: 'min-h-16 px-6 text-2xl font-bold',
};

/** Variants and sizes: DESIGN-SPEC 5.1. One `primary` per region; `danger` only on a confirm step. */
export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-2xl font-medium transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${sizes[size]} ${styles[variant]} ${className}`}
      {...rest}
    />
  );
}
