import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useInstallPrompt, type InstallSurface } from '../../lib/install-prompt';
import { Button } from '../ui/Button';
import { Icon } from '../ui/icons';
import { InstallHowToDialog } from './InstallHowToDialog';

/** Base placement per surface. /pin is positioned by the caller through `className` (float mode). */
const PLACEMENT: Record<InstallSurface, string> = {
  backoffice: 'mb-4',
  login: 'mx-auto mt-3 mb-1 w-full max-w-md',
  pin: '',
};

/**
 * The install strip plus the single how-to dialog host (always rendered, so one mount serves the
 * menu items too). The strip renders only when useInstallPrompt(surface).banner is true.
 */
export function InstallBanner({
  surface,
  className = '',
}: {
  surface: InstallSurface;
  /** Added to the strip root only (the /pin caller positions it in a free corner). */
  className?: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const { banner, install, dismiss } = useInstallPrompt(surface);
  if (surface === 'pin') {
    // Compact single-row pill (48 px, the height of the Help/Lang controls): no second line.
    return (
      <>
        {banner && (
          <div
            role="region"
            aria-label={t('install.banner.label')}
            data-testid="install-banner"
            data-surface={surface}
            className={`flex h-12 items-center overflow-hidden rounded-full border border-primary/20 bg-primary-soft ps-1 shadow-sm ${className}`}
          >
            <button
              type="button"
              data-testid="install-banner-action"
              onClick={() => void install()}
              className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full ps-3 pe-1 text-base font-bold whitespace-nowrap text-primary-dark focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-inset active:bg-white/60"
            >
              <Icon name="install" className="size-5" />
              <span className="truncate">{t('install.menu')}</span>
            </button>
            <button
              type="button"
              data-testid="install-banner-dismiss"
              aria-label={t('install.banner.dismiss')}
              onClick={dismiss}
              className="grid size-12 shrink-0 place-items-center rounded-full text-ink-soft focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-inset active:bg-white/60"
            >
              <Icon name="close" className="size-5" />
            </button>
          </div>
        )}
        <InstallHowToDialog />
      </>
    );
  }
  return (
    <>
      {banner && (
        <div
          role="region"
          aria-labelledby={titleId}
          data-testid="install-banner"
          data-surface={surface}
          className={`flex items-center gap-3 rounded-2xl border border-primary/20 bg-primary-soft p-2 ps-3 ${PLACEMENT[surface]} ${className}`}
        >
          <img src="/brand/diyaf-symbol.svg" alt="" className="size-10 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1">
            <div id={titleId} className="text-base leading-snug font-bold text-primary-dark">
              {t('install.banner.text')}
            </div>
            <div className="hidden text-sm leading-snug text-ink-soft sm:block">
              {t('install.banner.body')}
            </div>
          </div>
          <Button
            data-testid="install-banner-action"
            className="shrink-0 px-4"
            onClick={() => void install()}
          >
            {t('install.banner.action')}
          </Button>
          <button
            type="button"
            data-testid="install-banner-dismiss"
            aria-label={t('install.banner.dismiss')}
            onClick={dismiss}
            className="grid size-12 shrink-0 place-items-center rounded-2xl text-ink-soft focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-white/60"
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      <InstallHowToDialog />
    </>
  );
}
