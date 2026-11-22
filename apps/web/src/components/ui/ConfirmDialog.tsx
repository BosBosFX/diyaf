import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from './Alert';
import { Button } from './Button';
import { Dialog } from './Dialog';

/**
 * Destructive confirmation (DESIGN-SPEC 5.8). The confirm button is the solid `danger` one and
 * repeats the verb (`confirmLabel`); Cancel is `outline` and can say what stays (`cancelLabel`).
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  busy,
  error,
  onConfirm,
  onClose,
  'data-testid': testId,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  /** Translated reason shown when the server refuses (e.g. category still has items). */
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
  'data-testid'?: string;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      busy={busy}
      data-testid={testId}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {cancelLabel ?? t('common.cancel')}
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? t('common.saving') : (confirmLabel ?? t('common.delete'))}
          </Button>
        </>
      }
    >
      <p className="text-lg leading-relaxed text-ink">{body}</p>
      {error && (
        <div className="mt-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
    </Dialog>
  );
}
