import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseSarToHalalas } from '@diyaf/shared';
import { normalizeDigits } from '../../lib/digits';
import { halalasToInput } from '../../lib/format';
import { CurrencySign } from './CurrencySign';
import { FormField, controlClassFor, describedBy } from './FormField';

/**
 * SAR amount typed as "35.50", reported as integer halalas (3550). Parsing is the shared
 * integer-safe parser, so there is no float math. Invalid text reports `null` and shows an error.
 * Uncontrolled after mount: give it a `key` when the record changes.
 */
export function MoneyInput({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  wrapperClassName,
  onBlur,
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (halalas: number | null) => void;
  error?: string | null;
  hint?: string;
  wrapperClassName?: string;
  onBlur?: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value === null ? '' : halalasToInput(value));
  const [invalid, setInvalid] = useState(false);

  const shown = invalid ? t('validation.money') : (error ?? null);
  return (
    <FormField id={id} label={label} error={shown} hint={hint} className={wrapperClassName}>
      <div className="relative" dir="ltr">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          value={text}
          placeholder="0.00"
          onBlur={onBlur}
          onChange={(e) => {
            const v = normalizeDigits(e.target.value, 'decimal');
            setText(v);
            if (v.trim() === '') {
              setInvalid(false);
              onChange(null);
              return;
            }
            const parsed = parseSarToHalalas(v);
            setInvalid(parsed === null);
            onChange(parsed);
          }}
          className={`${controlClassFor({ error: shown })} pe-16 text-start rtl:text-end`}
          {...describedBy(id, shown, hint)}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 end-4 flex items-center text-base text-ink-soft"
        >
          <CurrencySign />
        </span>
      </div>
    </FormField>
  );
}
