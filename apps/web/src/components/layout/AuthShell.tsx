import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Logo } from '../Logo';
import { LangToggle } from '../LangToggle';
import { HelpLink } from '../../features/help/HelpButton';
import { ScrollArea } from '../ui/ScrollArea';
import { Toaster } from '../ui/Toaster';

/**
 * Full-height shell for the public auth screens. `compact` (the /pin screen) puts a 48 px logo and
 * the wordmark on one row, drops the tagline and tightens the card, so the whole PIN pad fits an
 * installed Android PWA viewport (about 1280 x 728, AUDIT P1-03).
 */
export function AuthShell({
  children,
  wide = false,
  compact = false,
}: {
  children: ReactNode;
  wide?: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <main
      data-testid="auth-shell"
      data-compact={compact || undefined}
      className="relative h-dvh bg-ivory"
    >
      <div className="absolute end-4 top-[max(1rem,env(safe-area-inset-top))] z-10 flex items-center gap-2">
        <HelpLink />
        <LangToggle />
      </div>
      {/* The document never scrolls (15.8): a tall card (phone, errors) scrolls in here, a short
          one is centred. */}
      <ScrollArea data-testid="auth-scroll" className="pt-safe pb-safe px-safe h-full">
        <div
          className={`flex min-h-full flex-col items-center justify-center ${compact ? 'p-4' : 'p-4 md:p-6'}`}
        >
          {compact ? (
            <div className="mb-3 flex items-center justify-center gap-3">
              <Logo size={48} />
              <h1 className="text-2xl font-bold text-primary">{t('app.name')}</h1>
            </div>
          ) : (
            <div className="mb-6 flex flex-col items-center gap-2 text-center">
              <Logo size={72} />
              <h1 className="text-3xl font-bold text-primary">{t('app.name')}</h1>
              <p className="text-ink-soft">{t('app.tagline')}</p>
            </div>
          )}
          <div
            className={`w-full rounded-3xl border border-line bg-white p-5 shadow-sm ${compact ? 'md:p-6' : 'md:p-8'} ${wide ? 'max-w-3xl' : 'max-w-md'}`}
          >
            {children}
          </div>
        </div>
      </ScrollArea>
      <Toaster />
    </main>
  );
}
