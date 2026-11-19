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
          <Button variant="secondary" onClick={onClose}>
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
