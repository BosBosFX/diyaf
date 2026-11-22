import { GateBlockedContext } from '../../app/device-gate/blocked-context';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { UnsavedGuard } from '../form/unsaved-guard';

/** Open dialogs, oldest first: only the last (topmost) reacts to Escape and traps Tab. */
/**
 * Open dialogs. The topmost one reacts to Escape and traps Tab: a dialog nested (in JSX) inside
 * another beats its parent; otherwise the one that opened last wins.
 */
const active = new Map<string, { parent: string | null; t: number }>();
let clock = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** True while any dialog or bottom sheet is open (the phone FAB hides itself). */
export function useAnyDialogOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => active.size > 0,
    () => false,
  );
}
const ParentDialog = createContext<string | null>(null);

function isAncestor(anc: string, of: string): boolean {
  for (let p = active.get(of)?.parent ?? null; p; p = active.get(p)?.parent ?? null) {
    if (p === anc) return true;
  }
  return false;
}

function isTop(id: string): boolean {
  const me = active.get(id);
  if (!me) return false;
  for (const [other, o] of active) {
    if (other === id || isAncestor(other, id)) continue;
    if (isAncestor(id, other) || o.t > me.t) return false;
  }
  return true;
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal. `sheet` slides in from the inline-end edge (forms), `center` is for confirms.
 * Escape (topmost dialog only) and backdrop tap close it; focus moves into the dialog, Tab stays
 * inside the topmost one, and focus returns to the opener on close.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  variant = 'center',
  busy = false,
  bare = false,
  guard,
  'data-testid': testId,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  variant?: 'center' | 'sheet';
  /** While busy, Escape and the backdrop do not close the dialog. */
  busy?: boolean;
  /** No body padding or scrolling: a child with its own scroll region (cart sheet) fills it. */
  bare?: boolean;
  /** Dirty form: backdrop, Escape and × ask "Leave without saving?" first (M15-SPEC B8). */
  guard?: UnsavedGuard;
  'data-testid'?: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  const parent = useContext(ParentDialog);
  // Hidden by the device gate: a portaled dialog must not trap focus or handle keys behind the overlay.
  const gateBlocked = useContext(GateBlockedContext);

  const guardRef = useRef(guard);
  useEffect(() => {
    onCloseRef.current = onClose;
    busyRef.current = busy;
    guardRef.current = guard;
  });

  /** Backdrop / Escape / ×: a dirty guarded form asks first; the explicit Cancel button does not. */
  const requestClose = useCallback(() => {
    const g = guardRef.current;
    if (g?.dirty) void g.confirmLeave().then((ok) => ok && onCloseRef.current());
    else onCloseRef.current();
  }, []);

  // The opener is remembered when the dialog opens (not when the trap re-arms after a gate block)
  // and gets focus back on close, if it is still in the document.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      if (opener?.isConnected) opener.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open || gateBlocked) return;
    const token = titleId;
    active.set(token, { parent, t: ++clock });
    emit();
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!isTop(token)) return;
      if (e.key === 'Escape') {
        if (!busyRef.current) requestClose();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (!panel.current.contains(active) || active === panel.current) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      active.delete(token);
      emit();
    };
  }, [open, gateBlocked, titleId, parent, requestClose]);

  if (!open) return null;
  const sheet = variant === 'sheet';
  return createPortal(
    <div
      inert={gateBlocked}
      className={`fixed inset-0 z-50 flex max-md:items-end max-md:justify-center ${
        sheet ? 'md:justify-end' : 'md:items-center md:justify-center md:p-4'
      }`}
    >
      <div
        className="absolute inset-0 bg-ink/40"
        aria-hidden
        onClick={() => !busy && requestClose()}
      />
      <div
        ref={panel}
        data-testid={testId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative flex flex-col bg-ivory shadow-xl outline-none max-md:w-full max-md:rounded-t-3xl motion-safe:max-md:animate-[sheet-up_200ms_ease-out] ${
          sheet
            ? 'max-md:h-[92dvh] md:h-dvh md:w-full md:max-w-xl md:rounded-s-3xl md:pt-safe md:pb-safe'
            : 'max-md:max-h-[92dvh] md:max-h-dvh md:w-full md:max-w-md md:rounded-3xl'
        }`}
      >
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line md:hidden"
        />
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-4">
          <h2 id={titleId} className="flex-1 text-xl font-bold text-primary">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={requestClose}
            className="grid size-12 place-items-center rounded-2xl text-2xl text-ink-soft focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft"
          >
            ×
          </button>
        </header>
        <div
          className={
            bare
              ? 'flex min-h-0 flex-1 flex-col'
              : `flex-1 overflow-y-auto overscroll-contain px-6 py-5 ${footer ? '' : 'max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]'}`
          }
        >
          <ParentDialog.Provider value={titleId}>{children}</ParentDialog.Provider>
        </div>
        {footer && (
          <footer
            className={`flex shrink-0 flex-wrap justify-end gap-3 border-t border-line bg-white px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-md:rounded-none max-md:[&>button]:flex-1 md:[&>button]:min-w-32 md:pb-4 ${
              sheet ? 'md:rounded-bs-3xl' : 'md:rounded-b-3xl'
            }`}
          >
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
