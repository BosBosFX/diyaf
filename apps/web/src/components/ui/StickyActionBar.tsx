import type { ReactNode } from 'react';
import { useToastOffset } from './Toaster';

/**
 * Bottom action bar for a page. Put it as the LAST child of a `page-pad` box: it bleeds out of the
 * padding with --page-pad, sticks to the bottom of the shell's content region and sits above the
 * home indicator when there is no tab bar. Errors render inside it. Toasts move above it.
 */
export function StickyActionBar({
  children,
  className = '',
  'data-testid': testId,
}: {
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  useToastOffset('above-bar');
  return (
    <div
      data-testid={testId}
      className={`sticky bottom-0 z-10 -mx-[var(--page-pad)] -mb-[var(--page-pad)] mt-6 border-t border-line bg-white/95 px-4 pt-3 shadow-bar backdrop-blur md:px-6 ${className}`}
      style={{ paddingBottom: 'max(0.75rem, var(--content-safe-bottom, 0px))' }}
    >
      <div className="mx-auto flex max-w-4xl items-center gap-3 max-md:[&>button]:flex-1">
        {children}
      </div>
    </div>
  );
}
