import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_CASH_MOVEMENT, parseSarToHalalas, type CashMovementType } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { CurrencySign } from '../../components/ui/CurrencySign';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { NumPad } from '../../components/ui/NumPad';
import { shiftRepo } from '../../db/repos';
import { useAuthStore } from '../../stores/auth-store';
import { toast } from '../../stores/toast-store';
import { salesErrorMessage } from '../pos/errors';
import { ManagerPinDialog } from '../pos/ManagerPinDialog';

/**
 * Cash in / cash out: amount on the NumPad + a reason. Cash out then asks for the manager PIN
 * (user decision: every cash-out) and the repo caps it at the drawer, shown as a plain message.
 */
export function CashDialog({
  type,
  open,
  onClose,
}: {
  type: CashMovementType;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const halalas = text === '' ? null : parseSarToHalalas(text);
  const amountOk = halalas !== null && halalas > 0 && halalas <= MAX_CASH_MOVEMENT;
  const reasonOk = reason.trim().length > 0;

  const reset = () => {
    setText('');
    setReason('');
    setError(null);
    setPin(false);
  };
  const close = () => {
    reset();
    onClose();
  };

  const save = async (approvedBy: string | null) => {
    if (!user || !amountOk || halalas === null) return;
    setBusy(true);
    setError(null);
    try {
      await shiftRepo.addCashMovement({
        type,
        amount: halalas,
        reason: reason.trim(),
        userId: user.id,
        approvedBy,
      });
      toast.success({ key: 'shifts.recorded' });
      close();
    } catch (e) {
      setError(salesErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (!amountOk || !reasonOk || busy) return;
    if (type === 'out') setPin(true);
    else void save(null);
  };

  const title = t(type === 'in' ? 'shifts.cashInTitle' : 'shifts.cashOutTitle');
  return (
    <>
      <Dialog
        open={open && !pin}
        onClose={close}
        title={title}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button disabled={!amountOk || !reasonOk || busy} onClick={submit}>
              {type === 'out' ? t('shifts.continue') : t('shifts.record')}
            </Button>
          </>
        }
      >
        <div className="mb-1 text-base font-medium">{t('shifts.amount')}</div>
        <div
          data-testid="cash-amount"
          className="mb-1 flex min-h-16 items-center justify-between rounded-2xl border border-line bg-white px-5 text-3xl font-bold"
        >
          <bdi dir="ltr" className="tabular-nums">
            {text === '' ? '0' : text}
          </bdi>
          <span className="text-base font-normal text-ink-soft">
            <CurrencySign />
          </span>
        </div>
        <p className="mb-3 min-h-6 text-sm text-ink-soft">
          {halalas === null && text !== '' ? (
            <span role="alert" className="text-danger">
              {t('shifts.amountInvalid')}
            </span>
          ) : halalas !== null && halalas > 0 ? (
            <Amount halalas={halalas} />
          ) : null}
        </p>
        <NumPad value={text} onChange={setText} />
        <Input
          id="cash-reason"
          label={t('shifts.reason')}
          value={reason}
          maxLength={200}
          wrapperClassName="mt-4"
          onChange={(e) => setReason(e.target.value)}
        />
        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-danger/10 px-4 py-3 text-danger">
            {error}
          </p>
        )}
      </Dialog>
      <ManagerPinDialog
        open={open && pin}
        title={t('shifts.cashOutApprove')}
        context={
          halalas !== null && (
            <>
              {t('shifts.cashOutContext')} · <Amount halalas={halalas} />
            </>
          )
        }
        onClose={() => setPin(false)}
        onApproved={(id) => {
          setPin(false);
          void save(id);
        }}
      />
    </>
  );
}
