import { useTranslation } from 'react-i18next';
import type { DeployEnv } from '@diyaf/shared';

/** Shown on every console page when the API reports `deployEnv = 'demo'`. */
export function DemoRibbon({ env }: { env: DeployEnv | undefined }) {
  const { t } = useTranslation();
  if (env !== 'demo') return null;
  return (
    <div
      data-testid="demo-ribbon"
      role="note"
      className="bg-sand px-4 py-1 text-center text-sm font-bold text-ink md:py-2 md:text-base"
    >
      {t('platform.demoRibbon')}
    </div>
  );
}
