import { useTranslation } from 'react-i18next';
import { Placeholder } from '../admin/Placeholder';
import { Button } from '../../components/ui/Button';
import { LangToggle } from '../../components/LangToggle';
import { useAuthStore } from '../../stores/auth-store';
import { logout } from '../../lib/session';

function StationShell({ titleKey }: { titleKey: string }) {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const name = user ? (i18n.language === 'ar' ? user.nameAr : user.nameEn) : '';
  return (
    <div className="flex min-h-dvh flex-col bg-ivory">
      <header className="flex min-h-16 items-center gap-3 bg-primary px-4 text-white">
        <span className="flex-1 text-xl font-bold">{t(titleKey)}</span>
        <span>{name}</span>
        <LangToggle className="text-ink" />
        <Button variant="secondary" onClick={() => void logout()}>
          {t('common.logout')}
        </Button>
      </header>
      <main className="flex-1 p-6">
        <Placeholder titleKey={titleKey} />
      </main>
    </div>
  );
}

export const PosPage = () => <StationShell titleKey="pages.pos" />;
export const KdsPage = () => <StationShell titleKey="pages.kds" />;
