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
}

let seq = 0;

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
    set((s) => ({ items: [...s.items, { id, kind, message, sig }] }));
    setTimeout(() => set((s) => ({ items: s.items.filter((i) => i.id !== id) })), 4500);
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
}));

export const toast = {
  success: (message: ToastMessage) => useToastStore.getState().push('success', message),
  error: (message: ToastMessage) => useToastStore.getState().push('error', message),
};
