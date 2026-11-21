import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ScrollArea } from '../../../components/ui/ScrollArea';
import { Button } from '../../../components/ui/Button';
import { useReceiptModel } from '../../../db/repos';
import { Receipt80mm } from './Receipt80mm';
import { printReceipt, useReceiptPrintStyle } from './print';

/**
 * /pos/receipt/:invoiceId: on-screen preview + the 80 mm print portal. `?autoprint=1` opens the
 * print dialog once the receipt is rendered; `?copy=1` (or Reprint) marks it as a copy.
 */
export function ReceiptPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { invoiceId } = useParams();
  const [params, setParams] = useSearchParams();
  const [copy, setCopy] = useState(params.get('copy') === '1');
  const model = useReceiptModel(invoiceId, copy);
  const autoprint = params.get('autoprint') === '1';
  const printed = useRef(false);
  useReceiptPrintStyle();

  useEffect(() => {
    if (!autoprint || !model || printed.current) return;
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
  }, [autoprint, model, setParams]);

  if (model === undefined) return <p className="p-6">{t('pos.receipt.loading')}</p>;
  if (model === null) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 p-6">
        <p>{t('pos.receipt.notFound')}</p>
        <Button onClick={() => void navigate('/pos/sales')}>{t('pos.receipt.back')}</Button>
      </div>
    );
  }

  const reprint = () => {
    if (!copy) setCopy(true);
    // Let the COPY label render before the print dialog snapshots the page.
    setTimeout(() => void printReceipt(), 50);
  };
  const newOrder = () => void navigate(model.tableName ? '/pos/tables' : '/pos');

  return (
    <div className="flex h-dvh flex-col bg-ivory">
      <ScrollArea className="flex-1 p-4 pt-safe">
        <div
          className="mx-auto w-fit rounded-xl bg-white p-3 shadow-md"
          data-testid="receipt-preview"
        >
          <Receipt80mm model={model} />
        </div>
      </ScrollArea>
      <div className="px-safe pb-safe shrink-0 border-t border-line bg-white">
        <div className="flex flex-wrap items-center justify-center gap-3 p-3 max-md:[&>button]:min-w-[40%] max-md:[&>button]:flex-1">
          <Button variant="ghost" onClick={() => void navigate(-1)}>
            {t('pos.receipt.back')}
          </Button>
          <Button variant="outline" onClick={reprint}>
            {t('pos.receipt.reprint')}
          </Button>
          <Button variant="outline" onClick={() => void printReceipt()}>
            {t('pos.receipt.print')}
          </Button>
          <Button size="lg" onClick={newOrder}>
            {t('pos.receipt.newOrder')}
          </Button>
        </div>
      </div>
      {createPortal(
        <div id="receipt-print" aria-hidden="true">
          <Receipt80mm model={model} />
        </div>,
        document.body,
      )}
    </div>
  );
}
