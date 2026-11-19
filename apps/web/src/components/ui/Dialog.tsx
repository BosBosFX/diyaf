import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

/**
 * Accessible modal. `sheet` slides in from the inline-end edge (forms), `center` is for confirms.
 * Escape and backdrop tap close it; focus moves into the dialog and returns on close.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  variant = 'center',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  variant?: 'center' | 'sheet';
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const sheet = variant === 'sheet';
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex ${sheet ? 'justify-end' : 'items-center justify-center p-4'}`}
    >
      <div className="absolute inset-0 bg-ink/40" aria-hidden onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative flex max-h-dvh flex-col bg-ivory shadow-xl outline-none ${
          sheet ? 'h-dvh w-full max-w-xl rounded-s-3xl' : 'w-full max-w-md rounded-3xl'
        }`}
      >
        <header className="flex items-center gap-3 border-b border-line px-6 py-4">
          <h2 id={titleId} className="flex-1 text-xl font-bold text-primary">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="grid size-12 place-items-center rounded-2xl text-2xl text-ink-soft active:bg-primary-soft"
          >
            ×
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <footer className="flex flex-wrap justify-end gap-3 border-t border-line bg-white/60 px-6 py-4 sm:rounded-be-3xl">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
