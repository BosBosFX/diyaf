import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NOTE_MAX, type OrderLineDraft } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Textarea } from '../../components/ui/Input';

/** Edit a line's kitchen note. (Line discount has its own dialog.) */
export function LineNoteDialog({
  line,
  title,
  onSave,
  onClose,
}: {
  line: OrderLineDraft;
  title: string;
  onSave: (note: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState(line.note ?? '');
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => onSave(note.trim() === '' ? null : note.trim())}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Textarea
        id="line-note"
        label={t('pos.cart.note')}
        value={note}
        maxLength={NOTE_MAX}
        autoFocus
        onChange={(e) => setNote(e.target.value)}
      />
    </Dialog>
  );
}

/** Per-line actions. Unsent lines: note, discount, edit options; every line: remove. */
export function LineActionsDialog({
  title,
  sent,
  canEditOptions,
  onNote,
  onDiscount,
  onEditOptions,
  onRemove,
  onClose,
}: {
  title: string;
  sent: boolean;
  canEditOptions: boolean;
  onNote: () => void;
  onDiscount: () => void;
  onEditOptions: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} title={title}>
      <div className="flex flex-col gap-2">
        {!sent && canEditOptions && (
          <Button variant="outline" onClick={onEditOptions}>
            {t('pos.cart.editOptions')}
          </Button>
        )}
        {!sent && (
          <>
            <Button variant="outline" onClick={onNote}>
              {t('pos.cart.note')}
            </Button>
            <Button variant="outline" onClick={onDiscount}>
              {t('pos.cart.lineDiscount')}
            </Button>
          </>
        )}
        <Button variant="danger-outline" className="mt-4" onClick={onRemove}>
          {t('common.remove')}
        </Button>
      </div>
    </Dialog>
  );
}
