import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UPLOAD_ACCEPT } from '@diyaf/shared';
import { uploadImage } from '../../lib/upload';
import { errorMessage } from '../../lib/errors';
import { Button } from './Button';

/** Pick → upload → preview. Value is the stored `/uploads/...` URL (or null). */
export function ImageUpload({
  value,
  onChange,
  label,
  shape = 'square',
}: {
  value: string | null;
  onChange: (url: string | null) => void;
  label: string;
  shape?: 'square' | 'wide';
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await uploadImage(file));
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div>
      <span className="mb-1 block text-base font-medium text-ink">{label}</span>
      <div className="flex items-center gap-4 rounded-2xl border border-line bg-white p-3">
        <div
          className={`grid shrink-0 place-items-center overflow-hidden rounded-2xl bg-primary-soft text-primary ${
            shape === 'wide' ? 'h-20 w-32' : 'size-20'
          }`}
        >
          {value ? (
            <img src={value} alt={label} className="size-full object-cover" />
          ) : (
            <svg
              aria-hidden
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <circle cx="9" cy="10" r="1.8" />
              <path d="m4 18 5-5 4 4 3-3 4 4" />
            </svg>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? t('common.uploading') : value ? t('image.change') : t('image.upload')}
            </Button>
            {value && !busy && (
              <Button variant="danger-ghost" onClick={() => onChange(null)}>
                {t('image.remove')}
              </Button>
            )}
          </div>
          <p className="text-sm text-ink-soft">{t('image.hint')}</p>
        </div>
        <input
          ref={input}
          type="file"
          accept={UPLOAD_ACCEPT}
          data-testid="image-input"
          className="sr-only"
          tabIndex={-1}
          aria-label={label}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </div>
      {error && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
