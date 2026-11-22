import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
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
  hint,
  note,
}: {
  value: string | null;
  onChange: (url: string | null) => void;
  label: string;
  shape?: 'square' | 'wide';
  /** Replaces the default `image.hint` line. */
  hint?: string;
  /** Shown under the control, e.g. "saved when you press Save". */
  note?: string;
}) {
  const { t } = useTranslation();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  const changeBtn = useRef<HTMLButtonElement>(null);
  const zone = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'change' | 'zone' | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hintText = hint ?? t('image.hint');

  const pick = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await uploadImage(file));
      focusNext.current = 'change';
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  // After the zone and the preview swap, move focus to the control that replaced the old one.
  useEffect(() => {
    const which = focusNext.current;
    if (!which) return;
    focusNext.current = null;
    (which === 'change' ? changeBtn : zone).current?.focus();
  }, [value]);

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const drag = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      void pick(e.dataTransfer?.files?.[0]);
    },
  };

  const spinner = (
    <span
      aria-hidden
      className="size-5 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin"
    />
  );

  const glyph = (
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
  );

  const zoneState = busy
    ? 'cursor-wait border-sand bg-sand-soft/40'
    : over
      ? 'border-primary bg-primary-soft'
      : error
        ? 'border-danger bg-white'
        : 'border-sand bg-sand-soft/40 active:bg-sand-soft';

  return (
    <div className="relative">
      <span className="mb-1 block text-base font-medium text-ink">{label}</span>
      {value ? (
        <div
          {...drag}
          className={`flex items-center gap-4 rounded-2xl border p-3 ${
            over ? 'border-primary bg-primary-soft' : 'border-line bg-white'
          }`}
        >
          <div
            className={`grid shrink-0 place-items-center overflow-hidden rounded-2xl border border-line bg-white text-primary ${
              shape === 'wide' ? 'h-20 w-32' : 'size-20'
            }`}
          >
            <img src={value} alt={label} className="size-full object-contain" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                ref={changeBtn}
                variant="outline"
                busy={busy}
                onClick={() => input.current?.click()}
              >
                {busy ? t('common.uploading') : t('image.change')}
              </Button>
              {!busy && (
                <Button
                  variant="danger-ghost"
                  onClick={() => {
                    onChange(null);
                    focusNext.current = 'zone';
                  }}
                >
                  {t('image.remove')}
                </Button>
              )}
            </div>
            <p id={hintId} className="text-sm text-ink-soft">
              {hintText}
            </p>
          </div>
        </div>
      ) : (
        <button
          type="button"
          ref={zone}
          data-testid="drop-zone"
          aria-describedby={busy ? undefined : hintId}
          aria-busy={busy || undefined}
          onClick={() => !busy && input.current?.click()}
          {...drag}
          className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none ${zoneState}`}
        >
          {busy ? (
            <span className="flex items-center gap-2 text-base font-medium text-ink">
              {spinner}
              {t('common.uploading')}
            </span>
          ) : (
            <>
              <span className="text-ink-soft">{glyph}</span>
              <span className="text-base font-medium text-ink">
                {over ? t('image.dropActive') : t('image.dropPrompt')}
              </span>
              <span id={hintId} className="text-sm text-ink-soft">
                {hintText}
              </span>
            </>
          )}
        </button>
      )}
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
      {note && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-ink-soft">
          <svg
            aria-hidden
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="mt-0.5 shrink-0"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <span>{note}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
