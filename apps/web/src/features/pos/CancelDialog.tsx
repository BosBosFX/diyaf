import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REASON_MAX } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';

/** Cancellation reason. `needsApproval` tells the cashier a manager PIN follows. */
export function CancelDialog({
  needsApproval,
  busy,
  onConfirm,
  onClose,
}: {
  needsApproval: boolean;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const blank = reason.trim() === '';
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('pos.cancel.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('pos.cancel.keep')}
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              setAttempted(true);
              if (!blank) onConfirm(reason.trim());
            }}
          >
            {t('pos.cancel.confirm')}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-lg">{t('pos.cancel.body')}</p>
      {needsApproval && (
        <p className="mb-4 rounded-xl bg-sand-soft px-4 py-3 text-base">
          {t('pos.cancel.needsApproval')}
        </p>
      )}
      <Input
        id="cancel-reason"
        label={t('pos.cancel.reason')}
        value={reason}
        maxLength={REASON_MAX}
        error={attempted && blank ? t('validation.required') : null}
        onChange={(e) => setReason(e.target.value)}
      />
    </Dialog>
  );
}
