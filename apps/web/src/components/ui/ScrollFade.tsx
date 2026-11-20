import { useEffect, useRef, useState, type ReactNode } from 'react';

const ACTIVE = '[aria-pressed="true"],[aria-selected="true"]';

/**
 * Horizontally scrollable row with a fade on the inline-start / inline-end edge only while more
 * content exists that way. Two sentinels + IntersectionObserver, so it is direction-agnostic (RTL).
 * The active chip/tab (aria-pressed / aria-selected) is scrolled into view.
 */
export function ScrollFade({
  className = '',
  children,
  ...aria
}: {
  className?: string;
  children: ReactNode;
  role?: string;
  'aria-label'?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const startSentinel = useRef<HTMLSpanElement>(null);
  const endSentinel = useRef<HTMLSpanElement>(null);
  const [moreStart, setMoreStart] = useState(false);
  const [moreEnd, setMoreEnd] = useState(false);

  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.target === startSentinel.current) setMoreStart(!e.isIntersecting);
          else if (e.target === endSentinel.current) setMoreEnd(!e.isIntersecting);
        }
      },
      { root, threshold: 0.5 },
    );
    if (startSentinel.current) io.observe(startSentinel.current);
    if (endSentinel.current) io.observe(endSentinel.current);
    return () => io.disconnect();
  }, []);

  // Runs after every render: cheap, and keeps the active chip visible when it changes.
  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>(ACTIVE);
    el?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  });

  const fade = 'pointer-events-none absolute inset-y-0 z-10 w-10 from-ivory to-transparent';
  return (
    <div className={`relative min-w-0 ${className}`}>
      <div ref={scroller} className="flex gap-2 overflow-x-auto pb-1" {...aria}>
        <span ref={startSentinel} aria-hidden className="w-px shrink-0 self-stretch" />
        {children}
        <span ref={endSentinel} aria-hidden className="w-px shrink-0 self-stretch" />
      </div>
      {moreStart && (
        <span
          aria-hidden
          data-testid="fade-start"
          className={`${fade} start-0 bg-linear-to-r rtl:bg-linear-to-l`}
        />
      )}
      {moreEnd && (
        <span
          aria-hidden
          data-testid="fade-end"
          className={`${fade} end-0 bg-linear-to-l rtl:bg-linear-to-r`}
        />
      )}
    </div>
  );
}
