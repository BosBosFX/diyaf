import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { FormLayoutKind } from '../layout/form-layout';
import { Button } from '../ui/Button';
import { Icon } from '../ui/icons';
import { StickyActionBar } from '../ui/StickyActionBar';

/** Save bar for page forms (M15-SPEC B9): status, Discard (when dirty) and Save. */
export function SaveBar({
  formId,
  dirty,
  saving,
  onDiscard,
  error,
  saveLabel,
  secondary,
  layout = 'form',
  'data-testid': testId = 'save-bar',
}: {
  formId: string;
  dirty: boolean;
  saving: boolean;
  onDiscard: () => void;
  error?: ReactNode;
  saveLabel?: string;
  secondary?: ReactNode;
  layout?: FormLayoutKind;
  'data-testid'?: string;
}) {
  const { t } = useTranslation();

  const discard = () => {
    onDiscard();
    requestAnimationFrame(() => {
      document
        .getElementById(formId)
        ?.querySelector<HTMLElement>('input:not([type=hidden]):not(:disabled),select,textarea')
        ?.focus();
    });
  };

  return (
    <StickyActionBar layout={layout} data-testid={testId}>
      {error && <div className="basis-full">{error}</div>}
      <div
        data-testid="save-status"
        aria-live="polite"
        className={`flex min-w-0 flex-1 items-center gap-2 text-base leading-snug ${
          dirty ? 'max-md:basis-full' : ''
        }`}
      >
        {saving ? (
          <span className="text-ink-soft">{t('common.saving')}</span>
        ) : dirty ? (
          <>
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-sand" />
            <span className="font-medium text-ink">{t('form.unsaved')}</span>
          </>
        ) : (
          <>
            <Icon name="check" className="size-5 shrink-0 text-primary" />
            <span className="text-ink-soft">{t('form.allSaved')}</span>
          </>
        )}
      </div>
      <div
        className={`flex shrink-0 gap-3 ${dirty ? 'max-md:w-full [&>button]:max-md:flex-1' : ''}`}
      >
        {secondary ??
          (dirty && (
            <Button
              variant="outline"
              data-testid="discard-button"
              className="md:min-w-28"
              disabled={saving}
              onClick={discard}
            >
              {t('form.discard')}
            </Button>
          ))}
        <Button
          type="submit"
          form={formId}
          variant="primary"
          className={dirty ? 'md:min-w-40' : 'min-w-32 md:min-w-40'}
          disabled={!dirty}
          busy={saving}
        >
          {saving ? t('common.saving') : (saveLabel ?? t('common.save'))}
        </Button>
      </div>
    </StickyActionBar>
  );
}
