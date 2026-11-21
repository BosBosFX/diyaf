import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { ApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/errors';
import { MAX_ATTEMPTS, usePinLockout } from './usePinLockout';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const MAX_LEN = 6;
const MIN_LEN = 4;

interface Props {
  /** Lockout is kept per device (persisted), so it survives user switch and reload. */
  deviceKey?: string;
  /** Resolve on success; throw (ApiError INVALID_CREDENTIALS counts as a failed attempt). */
  onSubmit: (pin: string) => Promise<void>;
  /**
   * 'login' = staff sign-in; 'approval' = manager approval (wrong PIN reads "Incorrect PIN", the
   * button says "Approve"). Default: inferred from a `approver-…` deviceKey (ManagerPinDialog).
   */
  mode?: 'login' | 'approval';
  /** Overrides the submit button label. */
  submitLabel?: string;
  /**
   * Two-column card from 1024 px: `intro` + dots + error + `footer` at the inline-start, keypad +
   * submit at the inline-end (P1-03). Without it the pad is a single stacked column (dialogs).
   */
  split?: boolean;
  /** Shown above the dots (avatar, name, prompt). */
  intro?: ReactNode;
  /** Shown under the error line (e.g. "Change user"). */
  footer?: ReactNode;
}

/** Same look as NumPad keys (DESIGN-SPEC 5.6): white, bordered, visible on any surface (P2-01). */
const KEY_CLS =
  'min-h-16 rounded-2xl border border-line bg-white text-3xl font-medium text-ink shadow-sm focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft disabled:opacity-40';

export function PinPad({
  onSubmit,
  deviceKey = 'default',
  mode,
  submitLabel,
  split = false,
  intro,
  footer,
}: Props) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const lock = usePinLockout(deviceKey);
  const disabled = busy || lock.locked;
  const approval =
    (mode ?? (deviceKey.startsWith('approver-') ? 'approval' : 'login')) === 'approval';
  const label = submitLabel ?? (approval ? t('pos.approval.approve') : t('pin.ok'));

  const press = (d: string) => setPin((p) => (p.length < MAX_LEN ? p + d : p));

  const submit = async () => {
    if (pin.length < MIN_LEN || disabled) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(pin);
      lock.reset();
    } catch (e) {
      // Only a wrong PIN counts; network/server errors do not.
      let failure: unknown = e;
      if (e instanceof ApiError && e.code === 'INVALID_CREDENTIALS') {
        lock.fail();
        if (approval) {
          failure = new ApiError(e.status, e.code, e.message, e.requestId, { context: 'approval' });
        }
      }
      setError(failure);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const dots = Math.max(MIN_LEN, pin.length);

  const status = (
    <>
      <div
        className="mb-3 flex justify-center gap-3"
        dir="ltr"
        role="img"
        aria-label={t('pin.enter')}
      >
        {Array.from({ length: dots }, (_, i) => (
          <span
            key={i}
            data-testid="pin-dot"
            data-filled={i < pin.length}
            className={`size-4 rounded-full border-2 border-primary ${i < pin.length ? 'bg-primary' : 'bg-transparent'}`}
          />
        ))}
      </div>
      <div className="min-h-6 text-center text-base">
        {lock.locked ? (
          <p role="alert" className="font-medium text-danger">
            {t('pin.locked', { seconds: lock.remaining })}
          </p>
        ) : (
          <>
            {error != null && (
              <p role="alert" className="font-medium text-danger">
                {errorMessage(t, error)}
              </p>
            )}
            {error != null && lock.attemptsLeft < MAX_ATTEMPTS && (
              <p className="mt-1 text-sm text-ink-soft">
                {t('pin.attemptsLeft', { count: lock.attemptsLeft })}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );

  const keypad = (
    <div className="mx-auto w-full max-w-xs">
      <div className="grid grid-cols-3 gap-3" dir="ltr">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            disabled={disabled}
            className={KEY_CLS}
            onClick={() => press(k)}
          >
            {k}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          className={`${KEY_CLS} text-base`}
          onClick={() => setPin('')}
        >
          {t('pin.clear')}
        </button>
        <button type="button" disabled={disabled} className={KEY_CLS} onClick={() => press('0')}>
          0
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('ui.deleteDigit')}
          className={KEY_CLS}
          onClick={() => setPin((p) => p.slice(0, -1))}
        >
          ⌫
        </button>
      </div>
      <Button
        className="mt-4 w-full"
        disabled={disabled || pin.length < MIN_LEN}
        onClick={() => void submit()}
      >
        {label}
      </Button>
    </div>
  );

  if (!split) {
    return (
      <div className="mx-auto w-full max-w-xs" data-testid="pin-pad">
        {intro}
        {status}
        <div className="mt-3">{keypad}</div>
        {footer}
      </div>
    );
  }

  // Wide card: [status | keypad] side by side; the stacked order (narrow) is status, keypad, footer.
  return (
    <div
      data-testid="pin-pad"
      data-layout="split"
      className="grid items-start gap-x-10 gap-y-4 lg:grid-cols-2"
    >
      <div className="flex flex-col justify-center lg:col-start-1 lg:row-start-1">
        {intro}
        {status}
      </div>
      <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">{keypad}</div>
      {footer && <div className="flex justify-center lg:col-start-1 lg:row-start-2">{footer}</div>}
    </div>
  );
}
