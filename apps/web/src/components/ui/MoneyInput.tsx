import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseSarToHalalas } from '@diyaf/shared';
import { halalasToInput } from '../../lib/format';
import { CurrencySign } from './CurrencySign';
import { FormField, controlClass, describedBy } from './FormField';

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
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (halalas: number | null) => void;
  error?: string | null;
  hint?: string;
  wrapperClassName?: string;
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
          onChange={(e) => {
            const v = e.target.value;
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
          className={`${controlClass} pe-16 text-start rtl:text-end ${shown ? 'border-danger' : 'border-line'}`}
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
