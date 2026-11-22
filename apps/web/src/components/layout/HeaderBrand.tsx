import { useTranslation } from 'react-i18next';

/** Brand lockup at the start of the back-office header; aligned with the sidebar column below. */
export function HeaderBrand({ expanded }: { expanded: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      data-testid="header-brand"
      className={`flex shrink-0 items-center self-stretch border-e border-line motion-safe:transition-[width] ${
        expanded ? 'w-64 gap-2.5 ps-[22px]' : 'w-20 justify-center'
      }`}
    >
      <img src="/brand/diyaf-symbol.svg" alt="" className="size-9 rounded-xl" />
      {expanded && (
        <span className="text-xl leading-none font-bold text-primary">{t('app.name')}</span>
      )}
    </div>
  );
}
