import { useTranslation } from 'react-i18next';
import { useInstallPrompt } from '../../lib/install-prompt';
import { Icon } from '../ui/icons';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none';

/**
 * Permanent "Install app" entry of the back office. Null when installed. `row`: a 56 px row for
 * the phone More sheet; `menu`: an item of the user-menu popover. `onActivate`
 * runs after install() was called (e.g. to close the More sheet).
 */
export function InstallMenuItem({
  variant,
  onActivate,
}: {
  variant: 'row' | 'menu';
  onActivate?: () => void;
}) {
  const { t } = useTranslation();
  const { menu, install } = useInstallPrompt('backoffice');
  if (!menu) return null;
  const go = () => {
    void install(); // called synchronously inside the click (native prompt needs the gesture)
    onActivate?.();
  };
  if (variant === 'row') {
    return (
      <button
        type="button"
        data-testid="install-menu-item"
        onClick={go}
        className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-lg font-medium text-ink active:bg-primary-soft ${FOCUS}`}
      >
        <Icon name="install" />
        <span className="truncate">{t('install.menu')}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      data-testid="install-menu-item"
      onClick={go}
      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-base font-medium text-ink focus-visible:bg-primary-soft focus-visible:outline-none active:bg-primary-soft"
    >
      <Icon name="install" className="size-5 text-ink-soft" />
      <span className="truncate">{t('install.menu')}</span>
    </button>
  );
}
