import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/ui/icons';

/** 48 px icon entry point to /help; remembers where to return to (state.from). */
export function HelpButton({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <Link
      to="/help"
      state={{ from: pathname }}
      aria-label={t('help.open')}
      className={`grid size-12 shrink-0 place-items-center rounded-2xl focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none ${className}`}
    >
      <Icon name="help" />
    </Link>
  );
}

/** Small text entry point for the public auth screens (next to the language toggle). */
export function HelpLink() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <Link
      to="/help"
      state={{ from: pathname }}
      className="inline-flex min-h-12 items-center rounded-2xl px-4 text-base font-medium text-primary focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft"
    >
      {t('help.open')}
    </Link>
  );
}
