import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Logo } from '../Logo';
import { LangToggle } from '../LangToggle';
import { Toaster } from '../ui/Toaster';

export function AuthShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-ivory p-6">
      <div className="absolute end-4 top-4">
        <LangToggle />
      </div>
      <div className="mb-6 flex flex-col items-center gap-2 text-center">
        <Logo size={72} />
        <h1 className="text-3xl font-bold text-primary">{t('app.name')}</h1>
        <p className="text-ink-soft">{t('app.tagline')}</p>
      </div>
      <div
        className={`w-full rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-8 ${wide ? 'max-w-3xl' : 'max-w-md'}`}
      >
        {children}
      </div>
      <Toaster />
    </main>
  );
}
