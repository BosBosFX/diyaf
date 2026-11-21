import { useTranslation } from 'react-i18next';

/** `onPrimary` (POS/KDS green header): outlined, so it never looks like the active nav item. */
export function LangToggle({
  className = '',
  tone = 'default',
}: {
  className?: string;
  tone?: 'default' | 'onPrimary';
}) {
  const { t, i18n } = useTranslation();
  const next = i18n.language === 'ar' ? 'en' : 'ar';
  const look =
    tone === 'onPrimary'
      ? 'border-white/40 bg-transparent text-white active:bg-white/15'
      : 'border-line bg-white text-ink active:bg-primary-soft';
  return (
    <button
      type="button"
      aria-label={t('common.languageLabel')}
      onClick={() => void i18n.changeLanguage(next)}
      className={`min-h-12 min-w-12 rounded-2xl border px-4 text-base font-medium focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none ${look} ${className}`}
    >
      {t('common.language')}
    </button>
  );
}
