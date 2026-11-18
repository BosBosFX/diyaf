import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { ErrorText } from '../../components/ui/ErrorText';
import { ApiError } from '../../lib/api-client';
import { MAX_ATTEMPTS, usePinLockout } from './usePinLockout';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const MAX_LEN = 6;

interface Props {
  /** Lockout is kept per device (persisted), so it survives user switch and reload. */
  deviceKey?: string;
  /** Resolve on success; throw (ApiError INVALID_CREDENTIALS counts as a failed attempt). */
  onSubmit: (pin: string) => Promise<void>;
}

export function PinPad({ onSubmit, deviceKey = 'default' }: Props) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const lock = usePinLockout(deviceKey);
  const disabled = busy || lock.locked;

  const press = (d: string) => setPin((p) => (p.length < MAX_LEN ? p + d : p));

  const submit = async () => {
    if (pin.length < 4 || disabled) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(pin);
      lock.reset();
    } catch (e) {
      // Only a wrong PIN counts; network/server errors do not.
      if (e instanceof ApiError && e.code === 'INVALID_CREDENTIALS') lock.fail();
      setError(e);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const keyCls =
    'min-h-16 rounded-2xl bg-ivory text-3xl font-medium text-ink active:bg-primary-soft disabled:opacity-40';

  return (
    <div className="mx-auto w-full max-w-xs" dir="ltr">
      <div className="mb-4 flex justify-center gap-3" aria-label={t('pin.enter')}>
        {Array.from({ length: MAX_LEN }, (_, i) => (
          <span
            key={i}
            data-testid="pin-dot"
            data-filled={i < pin.length}
            className={`size-4 rounded-full border-2 border-primary ${i < pin.length ? 'bg-primary' : 'bg-transparent'}`}
          />
        ))}
      </div>
      <div dir={document.documentElement.dir} className="mb-3 min-h-6 text-center">
        {lock.locked ? (
          <p role="alert" className="font-medium text-danger">
            {t('pin.locked', { seconds: lock.remaining })}
          </p>
        ) : (
          <>
            <ErrorText error={error} />
            {error != null && lock.attemptsLeft < MAX_ATTEMPTS && (
              <p className="mt-1 text-sm text-ink-soft">
                {t('pin.attemptsLeft', { count: lock.attemptsLeft })}
              </p>
            )}
          </>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            disabled={disabled}
            className={keyCls}
            onClick={() => press(k)}
          >
            {k}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          className={`${keyCls} text-base`}
          onClick={() => setPin('')}
        >
          {t('pin.clear')}
        </button>
        <button type="button" disabled={disabled} className={keyCls} onClick={() => press('0')}>
          0
        </button>
        <button
          type="button"
          disabled={disabled}
          className={`${keyCls} text-base`}
          onClick={() => setPin((p) => p.slice(0, -1))}
        >
          {t('pin.delete')}
        </button>
      </div>
      <Button
        className="mt-4 w-full"
        disabled={disabled || pin.length < 4}
        onClick={() => void submit()}
      >
        {t('pin.ok')}
      </Button>
    </div>
  );
}
