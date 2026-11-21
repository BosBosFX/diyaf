import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useInstallHowTo } from '../../lib/install-prompt';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon, type IconName } from '../ui/icons';

const Chip = ({ icon }: { icon: IconName }) => (
  <span className="mx-1 inline-grid size-8 place-items-center rounded-lg border border-line bg-white align-middle">
    <Icon name={icon} className="size-5 text-primary" />
  </span>
);

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft font-bold text-primary-dark tabular-nums">
        {n}
      </span>
      <div className="min-w-0 flex-1 text-base leading-relaxed text-ink">{children}</div>
    </li>
  );
}

/** Manual install steps (iOS Share sheet or the browser menu). Driven only by useInstallHowTo(). */
export function InstallHowToDialog() {
  const { t } = useTranslation();
  const { open, close } = useInstallHowTo();
  if (!open) return null;
  const ios = open === 'ios';
  return (
    <Dialog
      open
      onClose={close}
      title={t(ios ? 'install.howTo.titleIos' : 'install.howTo.titleManual')}
      footer={
        <Button onClick={close} data-testid="install-howto-done">
          {t('install.howTo.done')}
        </Button>
      }
    >
      <div data-testid="install-howto" data-method={open}>
        <p className="text-base leading-relaxed text-ink">
          {t(ios ? 'install.howTo.introIos' : 'install.howTo.introManual')}
        </p>
        <ol className="mt-4 flex flex-col divide-y divide-line">
          {ios ? (
            <>
              <Step n={1}>
                {t('install.howTo.ios1')}
                <Chip icon="share" />
                <p className="text-sm text-ink-soft">{t('install.howTo.ios1Hint')}</p>
              </Step>
              <Step n={2}>
                {t('install.howTo.ios2')}
                <Chip icon="addSquare" />
              </Step>
              <Step n={3}>{t('install.howTo.ios3')}</Step>
            </>
          ) : (
            <>
              <Step n={1}>{t('install.howTo.manual1')}</Step>
              <Step n={2}>{t('install.howTo.manual2')}</Step>
            </>
          )}
        </ol>
      </div>
    </Dialog>
  );
}
