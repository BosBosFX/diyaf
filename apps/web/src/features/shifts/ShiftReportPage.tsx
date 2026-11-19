import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { APPROVER_ROLES } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { useShiftReport } from '../../db/repos';
import { ShiftReport } from '../../print/ShiftReport';
import { useAuthStore } from '../../stores/auth-store';
import { printReceipt, useReceiptPrintStyle } from '../pos/receipt/print';
import { ManagerPinDialog } from '../pos/ManagerPinDialog';

/**
 * /pos/shift/report/:shiftId?kind=x|z&autoprint=1, outside the POS shell (like the receipt).
 * Z is the stored close report (never recomputed); X is live and shows the expected cash, so it
 * needs a manager PIN unless the signed-in user already is an approver (decision #90).
 */
export function ShiftReportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { shiftId } = useParams();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'z' ? 'z' : 'x';
  const role = useAuthStore((s) => s.user?.role);
  const needsPin = kind === 'x' && !(role && (APPROVER_ROLES as readonly string[]).includes(role));
  const [approved, setApproved] = useState(!needsPin);
  const report = useShiftReport(approved ? shiftId : null, kind);
  const autoprint = params.get('autoprint') === '1';
  const printed = useRef(false);
  useReceiptPrintStyle();

  useEffect(() => {
    if (!autoprint || !report || printed.current) return;
    printed.current = true;
    // Drop the flag so a refresh or back-navigation never prints again by surprise.
    setParams(
      (p) => {
        p.delete('autoprint');
        return p;
      },
      { replace: true },
    );
    void printReceipt();
  }, [autoprint, report, setParams]);

  const back = () =>
    void navigate(kind === 'z' ? '/pos/shift/open' : '/pos/shift', { replace: true });

  if (!approved) {
    return (
      <div className="h-dvh bg-ivory">
        <ManagerPinDialog
          open
          title={t('shifts.xApprove')}
          onApproved={() => setApproved(true)}
          onClose={() => void navigate(-1)}
        />
      </div>
    );
  }
  if (report === undefined) return <p className="p-6">{t('shifts.report.loading')}</p>;
  if (report === null) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 p-6">
        <p>{t('shifts.report.notFound')}</p>
        <Button onClick={() => void navigate('/pos/shift', { replace: true })}>
          {t('shifts.report.back')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-ivory">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div
          className="mx-auto w-fit rounded-xl bg-white p-3 shadow-md"
          data-testid="report-preview"
        >
          <ShiftReport report={report} />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-t border-line bg-white p-3">
        {kind === 'x' && (
          <Button variant="ghost" onClick={back}>
            {t('shifts.report.back')}
          </Button>
        )}
        <Button onClick={() => void printReceipt()}>{t('shifts.report.print')}</Button>
        {kind === 'z' && <Button onClick={back}>{t('shifts.report.newShift')}</Button>}
      </div>
      {createPortal(
        <div id="receipt-print" aria-hidden="true">
          <ShiftReport report={report} />
        </div>,
        document.body,
      )}
    </div>
  );
}
