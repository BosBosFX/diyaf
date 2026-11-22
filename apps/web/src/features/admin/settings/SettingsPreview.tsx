import { useTranslation } from 'react-i18next';
import type { ReceiptModel } from '@diyaf/shared';
import { Receipt80mm } from '../../pos/receipt/Receipt80mm';

/** The paper: the real 80 mm receipt, decorative for assistive tech, with a PREVIEW watermark. */
export function ReceiptPaper({ model, scroll }: { model: ReceiptModel; scroll: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={`relative mx-auto w-[80mm] max-w-full rounded-2xl border border-line bg-white py-4 shadow-sm ${
        scroll ? 'max-h-[calc(100dvh-16rem)] overflow-y-auto overscroll-contain' : ''
      }`}
    >
      <div aria-hidden="true">
        <Receipt80mm model={model} />
      </div>
      <div className="pointer-events-none absolute inset-0 grid place-items-center overflow-hidden">
        <span className="-rotate-[30deg] select-none text-6xl font-bold text-ink/10">
          {t('settings.previewTitle')}
        </span>
      </div>
    </div>
  );
}

/** Aside content at >= 1280 (heading + paper + note). */
export function SettingsPreview({ model }: { model: ReceiptModel }) {
  const { t } = useTranslation();
  return (
    <div data-testid="receipt-preview" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-bold text-ink">{t('settings.previewTitle')}</h2>
      </div>
      <ReceiptPaper model={model} scroll />
      <p className="text-sm leading-relaxed text-ink-soft">{t('settings.previewNote')}</p>
    </div>
  );
}

/** Sheet body below 1280. */
export function SettingsPreviewSheetBody({ model }: { model: ReceiptModel }) {
  const { t } = useTranslation();
  return (
    <div data-testid="receipt-preview-sheet" className="flex flex-col gap-3">
      <p className="text-sm leading-relaxed text-ink-soft">{t('settings.previewNote')}</p>
      <ReceiptPaper model={model} scroll={false} />
    </div>
  );
}
