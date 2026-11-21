import { useEffect, useRef, useState } from 'react';
import { useBreakpoint } from '../../lib/breakpoints';
import { useAnyDialogOpen } from './Dialog';
import { useRegisterFab } from './fab-context';
import { Button } from './Button';

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-6 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const SCROLL_DELTA = 8;

/**
 * Material 3 extended FAB for phones: collapses to an icon while #app-content scrolls down and
 * expands on scroll up / at top. Sits above the tab bar (`--shell-bottom` set by AppShell) and
 * hides while any dialog or sheet is open.
 */
export function Fab({
  label,
  onClick,
  disabled,
  testId,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  const dialogOpen = useAnyDialogOpen();
  const [collapsed, setCollapsed] = useState(false);
  const visible = !dialogOpen;
  useRegisterFab(true);

  const last = useRef(0);
  useEffect(() => {
    const el = document.getElementById('app-content');
    if (!el) return;
    last.current = el.scrollTop;
    let raf = 0;
    let pending = false;
    const update = () => {
      pending = false;
      const top = el.scrollTop;
      const d = top - last.current;
      if (top <= 16) setCollapsed(false);
      else if (d > SCROLL_DELTA) setCollapsed(true);
      else if (d < -SCROLL_DELTA) setCollapsed(false);
      if (Math.abs(d) > SCROLL_DELTA || top <= 16) last.current = top;
    };
    const onScroll = () => {
      if (pending) return;
      pending = true;
      raf = requestAnimationFrame(update);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  if (!visible) return null;
  return (
    <button
      type="button"
      data-testid={testId ?? 'fab'}
      data-collapsed={collapsed}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{ bottom: 'calc(var(--shell-bottom, env(safe-area-inset-bottom)) + 1rem)' }}
      className={`fixed end-4 z-30 inline-flex h-14 items-center justify-center rounded-2xl bg-primary text-lg font-bold text-white shadow-lg active:bg-primary-dark focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 motion-safe:transition-[padding,gap] ${
        collapsed ? 'w-14' : 'gap-2 px-5'
      }`}
    >
      <PlusIcon />
      {!collapsed && <span className="whitespace-nowrap">{label}</span>}
    </button>
  );
}

/**
 * A page's one primary create action: a header Button on tablet/desktop, a FAB on phones.
 * `hideOnPhone` drops it on phones (e.g. when an empty state already shows the same button).
 */
export function PrimaryAction({
  label,
  onClick,
  disabled,
  hideOnPhone = false,
  testId,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  hideOnPhone?: boolean;
  testId?: string;
}) {
  const phone = useBreakpoint() === 'phone';
  if (!phone) {
    return (
      <Button onClick={onClick} disabled={disabled} data-testid={testId}>
        {label}
      </Button>
    );
  }
  if (hideOnPhone) return null;
  return <Fab label={label} onClick={onClick} disabled={disabled} testId={testId} />;
}
