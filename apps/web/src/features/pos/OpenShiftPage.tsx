import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { MAX_OPENING_FLOAT, parseSarToHalalas } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { CurrencySign } from '../../components/ui/CurrencySign';
import { Button } from '../../components/ui/Button';
import { NumPad } from '../../components/ui/NumPad';
import { SalesError, salesRepo, useOpenShift } from '../../db/repos';
import { useAuthStore } from '../../stores/auth-store';
import { salesErrorMessage } from './errors';

/** Open the shift with an opening float. The POS refuses sales until one is open. */
export function OpenShiftPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const shift = useOpenShift();
  const user = useAuthStore((s) => s.user);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (shift) return <Navigate to="/pos" replace />;

  const halalas = text === '' ? 0 : parseSarToHalalas(text);
  const tooBig = halalas !== null && halalas > MAX_OPENING_FLOAT;
  const valid = halalas !== null && !tooBig;

  const submit = async () => {
    if (!valid || !user || busy) return;
    setBusy(true);
    setError(null);
    try {
      await salesRepo.openShift({ openingFloat: halalas, userId: user.id });
      void navigate('/pos', { replace: true });
    } catch (e) {
      // Already open (another tab): just go sell.
      if (e instanceof SalesError && e.code === 'SHIFT_ALREADY_OPEN') {
        void navigate('/pos', { replace: true });
        return;
      }
      setError(salesErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full justify-center p-4">
      <section className="my-auto grid w-full max-w-3xl gap-6 rounded-3xl bg-white p-8 shadow-sm md:grid-cols-2">
        <div className="flex flex-col justify-center gap-4">
          <h1 className="text-3xl font-bold text-primary">{t('pos.shift.title')}</h1>
          <p className="text-lg text-ink-soft">{t('pos.shift.subtitle')}</p>
          <div>
            <div className="mb-1 text-base font-medium">{t('pos.shift.float')}</div>
            <div
              data-testid="float-display"
              className="flex min-h-16 items-center justify-between rounded-2xl border border-line bg-ivory px-5 text-3xl font-bold"
            >
              <bdi dir="ltr" className="tabular-nums">
                {text === '' ? '0' : text}
              </bdi>
              <span className="text-base font-normal text-ink-soft">
                <CurrencySign />
              </span>
            </div>
            {halalas === null || tooBig ? (
              <p role="alert" className="mt-1 text-sm text-danger">
                {t('validation.money')}
              </p>
            ) : (
              <p className="mt-1 text-sm text-ink-soft">
                {t('pos.shift.floatHint')} <Amount halalas={halalas} />
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-danger">
              {error}
            </p>
          )}
          <Button disabled={!valid || busy} onClick={() => void submit()}>
            {busy ? t('common.saving') : t('pos.shift.open')}
          </Button>
        </div>
        <NumPad value={text} onChange={setText} />
      </section>
    </div>
  );
}
