import { useTranslation } from 'react-i18next';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'] as const;

/**
 * Touch number pad that edits a decimal string ("35.5"). At most `maxDecimals` decimals, no
 * leading zero runs. The caller parses the string (shared `parseSarToHalalas`), no math here.
 */
export function NumPad({
  value,
  onChange,
  maxDecimals = 2,
  maxLength = 9,
}: {
  value: string;
  onChange: (next: string) => void;
  maxDecimals?: number;
  maxLength?: number;
}) {
  const { t } = useTranslation();

  const press = (k: string) => {
    if (value.length >= maxLength) return;
    if (k === '.') {
      if (maxDecimals === 0 || value.includes('.')) return;
      onChange(value === '' ? '0.' : `${value}.`);
      return;
    }
    const dot = value.indexOf('.');
    if (dot >= 0 && value.length - dot - 1 >= maxDecimals) return;
    if (value === '0') {
      onChange(k);
      return;
    }
    onChange(value + k);
  };

  const keyCls =
    'min-h-16 rounded-2xl border border-line bg-white text-3xl font-medium text-ink shadow-sm focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft';
  return (
    <div className="grid grid-cols-3 gap-3" dir="ltr">
      {KEYS.map((k) => (
        <button key={k} type="button" className={keyCls} onClick={() => press(k)}>
          {k}
        </button>
      ))}
      <button
        type="button"
        aria-label={t('ui.deleteDigit')}
        className={keyCls}
        onClick={() => onChange(value.slice(0, -1))}
      >
        ⌫
      </button>
    </div>
  );
}
