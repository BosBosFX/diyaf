import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Placeholder } from './Placeholder';

export function DevicesPage() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <Link
        to="/device-setup"
        className="inline-flex min-h-12 w-fit items-center rounded-2xl bg-primary px-6 text-lg font-medium text-white"
      >
        {t('device.title')}
      </Link>
      <Placeholder titleKey="pages.devices" />
    </div>
  );
}
