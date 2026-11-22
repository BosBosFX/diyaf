import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { FabPresenceContext } from '../ui/fab-context';
import { useBreakpoint } from '../../lib/breakpoints';
import { ScrollArea } from '../ui/ScrollArea';

export interface AppShellProps {
  /** Inner content of the fixed top bar (the layout chooses per tier). */
  header: ReactNode;
  /** Full-height cell before the padded header row (tablet/desktop only), e.g. the brand lockup. */
  headerStart?: ReactNode;
  /** Header surface: back office white, POS primary. */
  tone?: 'white' | 'primary';
  /** Fixed strip under the header (POS offline strip). */
  banner?: ReactNode;
  /** `<Sidebar/>`; rendered only on tablet/desktop. */
  sidebar?: ReactNode;
  /** `<BottomTabBar/>`; rendered only on phone; null hides it. */
  bottomNav?: ReactNode;
  /** Content scrolls to the top when this changes (pass location.pathname). */
  scrollKey?: string;
  children: ReactNode;
}

/** Tab bar height: 1 border + 12 + 36 pill + 4 gap + 20 label + 8 = 81 px (M11 spec 2). */
const TABBAR = '5rem';

/**
 * The document never scrolls: header, sidebar and tab bar are fixed; only the content region
 * scrolls (ARCHITECTURE 15.8.3). The content has no padding: flowing pages use `page-pad`,
 * full-height pages use `h-full`.
 */
export function AppShell({
  header,
  headerStart,
  tone = 'white',
  banner,
  sidebar,
  bottomNav,
  scrollKey,
  children,
}: AppShellProps) {
  const bp = useBreakpoint();
  const [fabs, setFabs] = useState(0);
  const registerFab = useCallback(
    (on: boolean) => setFabs((n) => Math.max(0, n + (on ? 1 : -1))),
    [],
  );
  const phone = bp === 'phone';
  const showTabBar = phone && !!bottomNav;
  const vars = {
    '--shell-bottom': showTabBar
      ? `calc(${TABBAR} + 1px + max(0px, env(safe-area-inset-bottom) - 0.5rem))`
      : 'env(safe-area-inset-bottom)',
    '--content-safe-bottom': showTabBar ? '0px' : 'env(safe-area-inset-bottom)',
  } as CSSProperties;
  return (
    <div className="flex h-dvh flex-col bg-ivory" style={vars}>
      <header
        data-testid="app-header"
        className={`relative z-20 shrink-0 pt-safe ${
          tone === 'primary' ? 'bg-primary text-white' : 'border-b border-line bg-white'
        }`}
      >
        <div className="flex min-h-14 items-stretch md:min-h-16">
          {!phone && headerStart}
          <div className="flex min-w-0 flex-1 items-center gap-3 px-safe max-md:gap-2">
            {header}
          </div>
        </div>
      </header>
      {banner && <div className="shrink-0">{banner}</div>}
      <div className="flex min-h-0 flex-1">
        {!phone && sidebar}
        <ScrollArea
          as="main"
          id="app-content"
          data-testid="app-content"
          resetKey={scrollKey}
          className={`flex-1 scroll-pt-4 scroll-pb-24 ${fabs > 0 ? 'pb-24' : ''}`}
        >
          <FabPresenceContext.Provider value={registerFab}>{children}</FabPresenceContext.Provider>
        </ScrollArea>
      </div>
      {showTabBar && <div className="shrink-0">{bottomNav}</div>}
    </div>
  );
}
