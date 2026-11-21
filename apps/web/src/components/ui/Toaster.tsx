import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useToastStore } from '../../stores/toast-store';

const MAX_VISIBLE = 3;

/** 'default' = bottom-4; 'above-bar' = bottom-24 (pages with a sticky bottom bar). */
export type ToastOffset = 'default' | 'above-bar';

let offset: ToastOffset = 'default';
const listeners = new Set<() => void>();
function setOffset(next: ToastOffset) {
  if (next === offset) return;
  offset = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Call from a page with a sticky bottom bar: toasts sit above it while the page is mounted. */
export function useToastOffset(next: ToastOffset = 'above-bar') {
  useEffect(() => {
    setOffset(next);
    return () => setOffset('default');
  }, [next]);
}

const DIALOG = '[role=dialog][aria-modal=true]';

/** True while any modal dialog is open (dialogs are body-level portals, so watching body children is enough). */
function useDialogOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const check = () => setOpen(!!document.querySelector(DIALOG));
    check();
    const mo = new MutationObserver(check);
    mo.observe(document.body, { childList: true });
    return () => mo.disconnect();
  }, []);
  return open;
}

export function Toaster({ offset: forced }: { offset?: ToastOffset }) {
  const { t } = useTranslation();
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);
  const hold = useToastStore((s) => s.hold);
  const release = useToastStore((s) => s.release);
  const shared = useSyncExternalStore(
    subscribe,
    () => offset,
    () => offset,
  );
  const dialogOpen = useDialogOpen();
  const extra = (forced ?? shared) === 'above-bar' ? '6rem' : '1rem';
  return (
    <div
      role="status"
      aria-live="polite"
      style={
        dialogOpen
          ? { top: 'max(1rem, env(safe-area-inset-top))' }
          : { bottom: `calc(var(--shell-bottom, env(safe-area-inset-bottom)) + ${extra})` }
      }
      className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4"
    >
      {items.slice(-MAX_VISIBLE).map((i) => (
        <div
          key={i.id}
          onMouseEnter={() => hold(i.id)}
          onMouseLeave={() => release(i.id)}
          onFocus={() => hold(i.id)}
          onBlur={() => release(i.id)}
          className={`pointer-events-auto flex min-h-12 max-w-md items-center gap-3 rounded-2xl py-2 ps-5 pe-2 text-base text-white shadow-lg ${
            i.kind === 'success' ? 'bg-primary' : 'bg-danger'
          }`}
        >
          <span className="flex-1">
            {typeof i.message === 'function'
              ? i.message(t)
              : t(i.message.key, { ...i.message.params })}
          </span>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => dismiss(i.id)}
            className="grid size-12 shrink-0 place-items-center rounded-xl text-2xl focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none active:bg-white/20"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
