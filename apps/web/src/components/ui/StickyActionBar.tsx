import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ActionBarSlotContext } from '../layout/action-bar-slot';
import { ASIDE_GRID, FORM_COLUMN, FULL_COLUMN, type FormLayoutKind } from '../layout/form-layout';
import { useToastOffset } from './Toaster';

/**
 * Bottom action bar for a page. In the back office it portals into AdminLayout's full-bleed slot
 * (outside the page container); its inner row rebuilds the page's column geometry so Save lines up
 * with the form card. Without a slot it renders inline. Submit buttons in it need `form={formId}`
 * because the portal sits outside the <form>.
 */
export function StickyActionBar({
  children,
  layout = 'form',
  className = '',
  'data-testid': testId,
}: {
  children: ReactNode;
  layout?: FormLayoutKind;
  className?: string;
  'data-testid'?: string;
}) {
  useToastOffset('above-bar');
  const slot = useContext(ActionBarSlotContext);
  const row = <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{children}</div>;
  let inner;
  if (layout === 'full') inner = <div className={FULL_COLUMN}>{row}</div>;
  else if (layout === 'form-with-aside')
    inner = (
      <div className={`xl:grid xl:gap-6 ${ASIDE_GRID}`}>
        <div className={FORM_COLUMN}>{row}</div>
      </div>
    );
  else inner = <div className={FORM_COLUMN}>{row}</div>;
  const bar = (
    <div
      data-testid={testId}
      className={`border-t border-line bg-white/95 px-4 pt-3 shadow-bar backdrop-blur md:px-6 ${slot ? '' : 'sticky bottom-0 z-10'} ${className}`}
      style={{ paddingBottom: 'max(0.75rem, var(--content-safe-bottom, 0px))' }}
    >
      <div className="w-full max-w-6xl min-w-0">{inner}</div>
    </div>
  );
  return slot ? createPortal(bar, slot) : bar;
}
