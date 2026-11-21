import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DISCOUNT_REASON_PRESETS,
  REASON_MAX,
  discountAmount,
  discountIssue,
  discountReasonLabel,
  parsePercentToBp,
  parseSarToHalalas,
  type DiscountSpec,
  type DiscountType,
  type Halalas,
} from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { NumPad } from '../../components/ui/NumPad';
import { CurrencySign } from '../../components/ui/CurrencySign';
import { bpToPercentInput, halalasToInput } from '../../lib/format';

export interface DiscountValue extends DiscountSpec {
  reason: string;
}

const PRESETS = ['5', '10', '15', '20', '50'];

/**
 * Percent-or-amount discount with a mandatory reason. Validation is the shared `discountIssue`
 * against `base` (line gross, or the order discount base); amounts are never computed here.
 */
export function DiscountDialog({
  title,
  base,
  current,
  onApply,
  onRemove,
  onClose,
}: {
  title: string;
  base: Halalas;
  current: { type: DiscountType | null; value: number | null; reason: string | null };
  onApply: (d: DiscountValue) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'ar';
  const [type, setType] = useState<DiscountType>(current.type ?? 'percent');
  const [text, setText] = useState(() =>
    current.type === null || current.value === null
      ? ''
      : current.type === 'percent'
        ? bpToPercentInput(current.value)
        : halalasToInput(current.value),
  );
  const [reason, setReason] = useState(() =>
    current.reason ? discountReasonLabel(current.reason, lang) : '',
  );

  const value =
    text === '' ? null : type === 'percent' ? parsePercentToBp(text) : parseSarToHalalas(text);
  let valueError: string | null = null;
  if (value === null || value <= 0) valueError = t('pos.discount.invalidValue');
  else {
    const issue = discountIssue({ type, value }, base);
    if (issue) valueError = t(`pos.discount.issue.${issue}`);
  }
  const reasonError = reason.trim() === '' ? t('validation.required') : null;

  // Live preview from shared math: what the discount takes off and the amount left (P2-27).
  let preview: { off: number; total: number } | null = null;
  if (value !== null && value > 0 && !valueError) {
    const off = discountAmount({ type, value }, base);
    preview = { off, total: base - off };
  }
  const canApply = valueError === null && reasonError === null;

  const apply = () => {
    if (valueError || reasonError || value === null) return;
    onApply({ type, value, reason: reason.trim() });
  };

  const seg = (on: boolean) =>
    `min-h-12 flex-1 rounded-2xl px-4 text-lg font-medium ${on ? 'bg-primary text-white' : 'bg-primary-soft text-primary-dark active:bg-primary/20'}`;

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      title={title}
      footer={
        <>
          {current.type !== null && (
            <Button variant="danger-ghost" className="me-auto" onClick={onRemove}>
              {t('pos.discount.remove')}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!canApply} onClick={apply}>
            {t('pos.discount.apply')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex gap-2" role="radiogroup" aria-label={t('pos.discount.type')}>
          {(['percent', 'amount'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={type === k}
              className={seg(type === k)}
              onClick={() => {
                setType(k);
                setText('');
              }}
            >
              {t(`pos.discount.${k}`)}
            </button>
          ))}
        </div>
        <div>
          <div
            data-testid="discount-value"
            className="flex min-h-14 items-center justify-between rounded-2xl border border-line bg-white px-5 text-2xl font-bold"
          >
            <bdi dir="ltr">{text === '' ? '0' : text}</bdi>
            <span className="text-base font-normal text-ink-soft">
              {type === 'percent' ? '%' : <CurrencySign />}
            </span>
          </div>
          {text !== '' && valueError && (
            <p role="alert" className="mt-1 text-sm text-danger">
              {valueError}
            </p>
          )}
          {preview && (
            <p
              data-testid="discount-preview"
              className="mt-2 text-base font-medium text-primary-dark"
            >
              {t('pos.discount.previewOff')}{' '}
              <bdi dir="ltr">
                −<Amount halalas={preview.off} />
              </bdi>
              {' · '}
              {t('pos.discount.previewTotal')} <Amount halalas={preview.total} />
            </p>
          )}
        </div>
        {type === 'percent' && (
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setText(p)}
                className="min-h-12 min-w-16 rounded-2xl border border-line bg-white px-4 text-lg active:bg-primary-soft"
              >
                <bdi dir="ltr">{p}%</bdi>
              </button>
            ))}
          </div>
        )}
        <NumPad value={text} onChange={setText} />
        <div>
          <div className="mb-1 text-sm text-ink-soft">{t('pos.discount.presets')}</div>
          <div className="flex flex-wrap gap-2">
            {DISCOUNT_REASON_PRESETS.map((p) => {
              const label = p[lang];
              return (
                <button
                  key={p.key}
                  type="button"
                  aria-pressed={reason.trim() === label}
                  onClick={() => setReason(label)}
                  className={`min-h-12 rounded-full border px-4 text-base ${
                    reason.trim() === label
                      ? 'border-primary bg-primary text-white'
                      : 'border-line bg-white text-ink active:bg-primary-soft'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <Input
          id="discount-reason"
          label={t('pos.discount.reason')}
          value={reason}
          maxLength={REASON_MAX}

          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Dialog>
  );
}
