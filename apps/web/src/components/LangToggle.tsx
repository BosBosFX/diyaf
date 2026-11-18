import { useTranslation } from 'react-i18next';

export function LangToggle({ className = '' }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const next = i18n.language === 'ar' ? 'en' : 'ar';
  return (
    <button
      type="button"
      aria-label={t('common.languageLabel')}
      onClick={() => void i18n.changeLanguage(next)}
      className={`min-h-12 min-w-12 rounded-2xl border border-line bg-white px-4 text-base font-medium text-ink active:bg-primary-soft ${className}`}
    >
      {t('common.language')}
    </button>
  );
}
