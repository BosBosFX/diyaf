import type { TFunction } from 'i18next';
import { create } from 'zustand';

/** Translated at render time with the CURRENT language; never a pre-rendered string. */
export type ToastMessage =
  { key: string; params?: Record<string, unknown> } | ((t: TFunction) => string);

export interface ToastItem {
  id: number;
  kind: 'success' | 'error';
  message: ToastMessage;
  /** Dedupe signature (null for function messages). */
  sig?: string | null;
}

interface ToastState {
  items: ToastItem[];
  push: (kind: ToastItem['kind'], message: ToastMessage) => void;
  dismiss: (id: number) => void;
  /** Hover/focus on an error toast keeps it on screen; leaving restarts its timer. */
  hold: (id: number) => void;
  release: (id: number) => void;
}

/** DESIGN-SPEC 5.10: success 3 s, error 6 s; at most 3 are kept (oldest dropped). */
export const TOAST_MS = { success: 3000, error: 6000 } as const;
const MAX_TOASTS = 3;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

let seq = 0;

function arm(id: number, ms: number) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => useToastStore.getState().dismiss(id), ms),
  );
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (kind, message) => {
    // One visible toast per identical key+params (a repeated event must not stack copies).
    const sig =
      typeof message === 'function'
        ? null
        : `${kind}|${message.key}|${JSON.stringify(message.params ?? {})}`;
    if (sig !== null && useToastStore.getState().items.some((i) => i.sig === sig)) return;
    const id = ++seq;
    set((s) => ({ items: [...s.items, { id, kind, message, sig }].slice(-MAX_TOASTS) }));
    arm(id, TOAST_MS[kind]);
  },
  dismiss: (id) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
  },
  hold: (id) => {
    if (useToastStore.getState().items.find((i) => i.id === id)?.kind !== 'error') return;
    clearTimeout(timers.get(id));
    timers.delete(id);
  },
  release: (id) => {
    const item = useToastStore.getState().items.find((i) => i.id === id);
    if (item?.kind === 'error' && !timers.has(id)) arm(id, TOAST_MS.error);
  },
}));

export const toast = {
  success: (message: ToastMessage) => useToastStore.getState().push('success', message),
  error: (message: ToastMessage) => useToastStore.getState().push('error', message),
};
