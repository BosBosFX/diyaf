import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { parseSarToHalalas } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { StickyActionBar } from '../../components/ui/StickyActionBar';
import { CurrencySign } from '../../components/ui/CurrencySign';
import { Button } from '../../components/ui/Button';
import { NumPad } from '../../components/ui/NumPad';
import {
  SalesError,
  shiftRepo,
  useActiveOrderCount,
  useCloseReveal,
  type ClosePreview,
} from '../../db/repos';
import { useAuthStore } from '../../stores/auth-store';
import { salesErrorMessage } from '../pos/errors';
import { ManagerPinDialog } from '../pos/ManagerPinDialog';

/** Counted cash cap (repo: 1M SAR in halalas, INVALID_AMOUNT beyond). */
const MAX_COUNTED_CASH = 100_000_000;

type Gate = null | 'close' | 'recount';

/**
 * /pos/shift/close, blind count (decision #90): the cashier enters the counted cash first, with no
 * expected figure on screen; only then the result is revealed. Variance ≠ 0 needs the manager PIN
 * to close, and Recount after the reveal needs it too (so nobody recounts to zero to dodge it).
 */
export function ShiftClosePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const active = useActiveOrderCount();
  const [text, setText] = useState('');
  // The reveal is persisted by the repo (previewClose), so leaving, reloading or a stale error can
  // never return to a blank count without the recount PIN (decision #90).
  const persisted = useCloseReveal();
  const [fresh, setFresh] = useState<ClosePreview | null>(null);
  const [counting, setCounting] = useState(false);
  const [recountBy, setRecountBy] = useState<string | null>(null);
  const preview = counting ? null : (fresh ?? persisted ?? null);
  const [gate, setGate] = useState<Gate>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const counted = text === '' ? null : parseSarToHalalas(text);
  const countedOk = counted !== null && counted <= MAX_COUNTED_CASH;

  if (active === undefined || persisted === undefined)
    return <p className="p-6">{t('app.loading')}</p>;

  if (active > 0) {
    return (
      <div className="page-pad flex min-h-full flex-col">
        <section
          role="alert"
          className="m-auto w-full max-w-xl space-y-4 rounded-3xl bg-white p-8 text-center shadow-sm"
        >
          <h1 className="text-2xl font-bold text-danger">{t('shifts.close.blockedTitle')}</h1>
          <p className="text-lg">{t('shifts.close.blockedBody', { count: active })}</p>
          <Link
            to="/pos/orders"
            className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-primary px-6 text-lg font-medium text-white"
          >
            {t('shifts.close.viewOrders')}
          </Link>
        </section>
      </div>
    );
  }

  const reveal = async () => {
    if (!countedOk || counted === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      setFresh(await shiftRepo.previewClose(counted));
      setCounting(false);
    } catch (e) {
      setError(salesErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const close = async (approvedBy: string | null) => {
    if (!preview || !user || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await shiftRepo.closeShift({
        countedCash: preview.countedCash,
        expectedCash: preview.expectedCash,
        userId: user.id,
        approvedBy: preview.needsApproval ? (approvedBy ?? recountBy) : null,
      });
      void navigate(`/pos/shift/report/${res.shift.id}?kind=z&autoprint=1`, { replace: true });
    } catch (e) {
      setError(salesErrorMessage(t, e));
      // The drawer figures moved (e.g. a late payment): the old reveal is void, count again.
      if (e instanceof SalesError && e.code === 'STALE_SHIFT') {
        // Re-load the persisted reveal; never fall back to a blank, PIN-free count.
        setFresh(await shiftRepo.getCloseReveal().catch(() => null));
        setCounting(false);
      }
      setBusy(false);
    }
  };

  const recount = (approver: string) => {
    setRecountBy(approver);
    setCounting(true);
    setFresh(null);
    setText('');
    setError(null);
  };

  const onApproved = (id: string) => {
    const g = gate;
    setGate(null);
    if (g === 'recount') recount(id);
    else if (g === 'close') void close(id);
  };

  const errorBox = error && (
    <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-danger">
      {error}
    </p>
  );

  if (!preview) {
    return (
      <div className="page-pad flex min-h-full flex-col">
        <section className="m-auto grid w-full max-w-3xl gap-6 rounded-3xl bg-white p-8 shadow-sm md:grid-cols-2">
          <div className="flex flex-col justify-center gap-4">
            <h1 className="text-3xl font-bold text-primary">{t('shifts.close.title')}</h1>
            <p className="text-lg text-ink-soft">{t('shifts.close.countPrompt')}</p>
            <div>
              <div className="mb-1 text-base font-medium">{t('shifts.close.counted')}</div>
              <div
                data-testid="count-display"
                className="flex min-h-16 items-center justify-between rounded-2xl border border-line bg-ivory px-5 text-3xl font-bold"
              >
                <bdi dir="ltr" className="tabular-nums">
                  {text === '' ? '0' : text}
                </bdi>
                <span className="text-base font-normal text-ink-soft">
                  <CurrencySign />
                </span>
              </div>
              {text !== '' && !countedOk && (
                <p role="alert" className="mt-1 text-sm text-danger">
                  {t('validation.money')}
                </p>
              )}
            </div>
          </div>
          <NumPad value={text} onChange={setText} />
        </section>
        <StickyActionBar data-testid="close-action-bar">
          <div className="w-full space-y-2">
            {errorBox}
            <Button
              className="w-full"
              size="lg"
              disabled={!countedOk || busy}
              onClick={() => void reveal()}
            >
              {t('shifts.close.reveal')}
            </Button>
          </div>
        </StickyActionBar>
      </div>
    );
  }

  const v = preview.variance;
  const verdict = v === 0 ? 'match' : v > 0 ? 'over' : 'short';
  return (
    <div className="page-pad flex min-h-full flex-col">
      <section className="m-auto w-full max-w-xl space-y-5 rounded-3xl bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold text-primary">{t('shifts.close.title')}</h1>
        <dl className="space-y-3 text-xl">
          <div className="flex justify-between">
            <dt className="text-ink-soft">{t('shifts.close.counted')}</dt>
            <dd className="font-bold">
              <Amount halalas={preview.countedCash} />
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-ink-soft">{t('shifts.close.expected')}</dt>
            <dd className="font-bold">
              <Amount halalas={preview.expectedCash} />
            </dd>
          </div>
          <div
            data-testid="variance"
            data-variance={v}
            className={`flex items-center justify-between rounded-2xl px-4 py-3 ${
              v === 0 ? 'bg-primary-soft text-primary-dark' : 'bg-danger/10 text-danger'
            }`}
          >
            <dt>
              {t('shifts.close.variance')} · {t(`shifts.close.${verdict}`)}
            </dt>
            <dd className="font-bold">
              <Amount halalas={v} />
            </dd>
          </div>
        </dl>
      </section>
      <StickyActionBar data-testid="close-action-bar">
        <div className="w-full space-y-2">
          {errorBox}
          <div className="flex gap-3">
            <Button
              variant="ghost"
              className="flex-1"
              disabled={busy}
              onClick={() => setGate('recount')}
            >
              {t('shifts.close.recount')}
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              size="lg"
              disabled={busy}
              onClick={() =>
                preview.needsApproval && !recountBy ? setGate('close') : void close(null)
              }
            >
              {busy ? t('shifts.close.closing') : t('shifts.close.confirm')}
            </Button>
          </div>
        </div>
      </StickyActionBar>
      <ManagerPinDialog
        open={gate !== null}
        title={t(gate === 'recount' ? 'shifts.close.approveRecount' : 'shifts.close.approveClose')}
        context={
          gate === 'recount' ? (
            t('shifts.close.recountContext')
          ) : preview ? (
            <>
              {t('shifts.close.closeContext')} <Amount halalas={preview.variance} />
            </>
          ) : undefined
        }
        onClose={() => setGate(null)}
        onApproved={onApproved}
      />
    </div>
  );
}
