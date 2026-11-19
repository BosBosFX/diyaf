import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  REASON_MAX,
  discountIssue,
  parsePercentToBp,
  parseSarToHalalas,
  type DiscountSpec,
  type DiscountType,
  type Halalas,
} from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { NumPad } from '../../components/ui/NumPad';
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
  const { t } = useTranslation();
  const [type, setType] = useState<DiscountType>(current.type ?? 'percent');
  const [text, setText] = useState(() =>
    current.type === null || current.value === null
      ? ''
      : current.type === 'percent'
        ? bpToPercentInput(current.value)
        : halalasToInput(current.value),
  );
  const [reason, setReason] = useState(current.reason ?? '');
  const [attempted, setAttempted] = useState(false);

  const value =
    text === '' ? null : type === 'percent' ? parsePercentToBp(text) : parseSarToHalalas(text);
  let valueError: string | null = null;
  if (value === null || value <= 0) valueError = t('pos.discount.invalidValue');
  else {
    const issue = discountIssue({ type, value }, base);
    if (issue) valueError = t(`pos.discount.issue.${issue}`);
  }
  const reasonError = reason.trim() === '' ? t('validation.required') : null;

  const apply = () => {
    setAttempted(true);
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
            <Button variant="ghost" className="me-auto text-danger" onClick={onRemove}>
              {t('pos.discount.remove')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={apply}>{t('pos.discount.apply')}</Button>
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
              {type === 'percent' ? '%' : t('common.currency')}
            </span>
          </div>
          {attempted && valueError && (
            <p role="alert" className="mt-1 text-sm text-danger">
              {valueError}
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
        <Input
          id="discount-reason"
          label={t('pos.discount.reason')}
          value={reason}
          maxLength={REASON_MAX}
          error={attempted ? reasonError : null}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Dialog>
  );
}
