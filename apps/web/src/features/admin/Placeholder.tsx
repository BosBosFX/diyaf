import { useTranslation } from 'react-i18next';

export function Placeholder({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return (
    <section className="rounded-3xl border border-dashed border-sand bg-white p-10 text-center">
      <h2 className="mb-2 text-2xl font-bold text-primary">{t(titleKey)}</h2>
      <p className="text-ink-soft">{t('common.comingSoon')}</p>
    </section>
  );
}
