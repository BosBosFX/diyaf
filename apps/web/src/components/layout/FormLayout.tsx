import type { ReactNode } from 'react';
import { ASIDE_GRID, FORM_COLUMN, FULL_COLUMN, type FormLayoutKind } from './form-layout';

export type { FormLayoutKind };

/** Start-aligned form column (no mx-auto): the form starts where list pages start. */
export function FormLayout({
  kind = 'form',
  aside,
  children,
}: {
  kind?: FormLayoutKind;
  /** Only for 'form-with-aside'; shown at >= 1280. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  if (kind === 'full') return <div className={FULL_COLUMN}>{children}</div>;
  if (kind === 'form-with-aside') {
    return (
      <div className={`grid gap-6 xl:items-start ${ASIDE_GRID}`}>
        <div className={FORM_COLUMN}>{children}</div>
        <aside className="hidden xl:sticky xl:top-0 xl:block">{aside}</aside>
      </div>
    );
  }
  return <div className={FORM_COLUMN}>{children}</div>;
}
