import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';
import i18n from '../i18n';
import { getBreakpoint } from '../lib/breakpoints';
import { readSidebarPref, useSidebarState, writeSidebarPref } from '../lib/sidebar-pref';
import { AppShell } from '../components/layout/AppShell';
import { Sidebar, type NavItem } from '../components/layout/Sidebar';
import { BottomTabBar } from '../components/layout/BottomTabBar';
import { Dialog } from '../components/ui/Dialog';
import { ScrollArea } from '../components/ui/ScrollArea';
import { Table, Td, Th } from '../components/ui/Table';
import { ListCard, ListCards } from '../components/ui/ListCard';
import { StickyActionBar } from '../components/ui/StickyActionBar';
import { Icon } from '../components/ui/icons';
import { mockBreakpoint } from './utils/viewport';

const ITEMS: NavItem[] = [
  { to: '/admin', label: 'Dash', icon: 'dashboard', end: true },
  { to: '/admin/reports', label: 'Reps', icon: 'reports' },
];
const MORE: NavItem[] = [{ to: '/admin/staff', label: 'Staffing', icon: 'staff' }];

const at = (ui: ReactElement, path = '/admin') => (
  <I18nextProvider i18n={i18n}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={ui} />
      </Routes>
    </MemoryRouter>
  </I18nextProvider>
);

let restore: (() => void) | null = null;
const setBp = (bp: 'phone' | 'tablet' | 'desktop') => {
  restore?.();
  restore = mockBreakpoint(bp);
};

beforeEach(async () => {
  localStorage.clear();
  await act(() => i18n.changeLanguage('en'));
});
afterEach(async () => {
  restore?.();
  restore = null;
  vi.restoreAllMocks();
  await act(() => i18n.changeLanguage('ar'));
});

describe('useBreakpoint / mockBreakpoint', () => {
  it('jsdom without matchMedia is desktop', () => {
    expect(window.matchMedia).toBeUndefined();
    expect(getBreakpoint()).toBe('desktop');
  });

  it.each(['phone', 'tablet', 'desktop'] as const)('mocks %s and restores', (bp) => {
    const r = mockBreakpoint(bp);
    expect(getBreakpoint()).toBe(bp);
    r();
    expect(getBreakpoint()).toBe('desktop');
  });

  it('1279 px is still the tablet tier (threshold is 1280)', () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('768') && !q.includes('1280'),
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as never;
    expect(getBreakpoint()).toBe('tablet');
    window.matchMedia = original;
  });
});

describe('sidebar-pref', () => {
  it('defaults: desktop expanded, tablet collapsed; writes only the current tier', () => {
    expect(readSidebarPref('u1', 'desktop')).toBe('expanded');
    expect(readSidebarPref('u1', 'tablet')).toBe('collapsed');
    writeSidebarPref('u1', 'desktop', 'collapsed');
    expect(readSidebarPref('u1', 'desktop')).toBe('collapsed');
    expect(readSidebarPref('u1', 'tablet')).toBe('collapsed');
    writeSidebarPref('u1', 'tablet', 'expanded');
    expect(readSidebarPref('u1', 'desktop')).toBe('collapsed');
    expect(JSON.parse(localStorage.getItem('diyaf.ui.sidebar:u1')!)).toEqual({
      v: 1,
      desktop: 'collapsed',
      tablet: 'expanded',
    });
    expect(readSidebarPref('u2', 'desktop')).toBe('expanded');
    expect(readSidebarPref(null, 'desktop')).toBe('expanded');
  });

  it('bad JSON, wrong version and throwing storage never throw', () => {
    localStorage.setItem('diyaf.ui.sidebar:u1', '{nope');
    expect(readSidebarPref('u1', 'desktop')).toBe('expanded');
    localStorage.setItem('diyaf.ui.sidebar:u1', JSON.stringify({ v: 2, desktop: 'collapsed' }));
    expect(readSidebarPref('u1', 'desktop')).toBe('expanded');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(readSidebarPref('u1', 'tablet')).toBe('collapsed');
    expect(() => writeSidebarPref('u1', 'tablet', 'expanded')).not.toThrow();
  });
});

/** AdminLayout owns the sidebar state (lifted for the header brand); tests do the same. */
function StatefulSidebar({ viewerId }: { viewerId: string | null }) {
  const { expanded, toggle } = useSidebarState(viewerId);
  return <Sidebar items={ITEMS} ariaLabel="Main" expanded={expanded} onToggle={toggle} />;
}

describe('Sidebar', () => {
  const sidebar = (viewer: string | null = 'u1') => <StatefulSidebar viewerId={viewer} />;

  it('desktop: expanded by default with labels; toggle collapses to a rail and persists the tier', () => {
    setBp('desktop');
    render(at(sidebar()));
    const aside = screen.getByTestId('app-sidebar');
    expect(aside).toHaveClass('w-64');
    expect(screen.getByText('Dash')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: i18n.t('shell.collapse') });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(aside).toHaveClass('w-20');
    expect(screen.getByRole('button', { name: i18n.t('shell.expand') })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // rail: icon-only links keep an accessible name and a tooltip
    expect(screen.getByRole('link', { name: 'Dash' })).toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseEnter(screen.getByRole('link', { name: 'Dash' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dash');
    expect(screen.getByRole('tooltip')).toHaveClass('fixed');
    fireEvent.mouseLeave(screen.getByRole('link', { name: 'Dash' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(readSidebarPref('u1', 'desktop')).toBe('collapsed');
    expect(readSidebarPref('u1', 'tablet')).toBe('collapsed'); // untouched default
  });

  it('remembers the choice after a remount, per user', () => {
    setBp('desktop');
    const first = render(at(sidebar('u1')));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('shell.collapse') }));
    first.unmount();
    render(at(sidebar('u1')));
    expect(screen.getByTestId('app-sidebar')).toHaveClass('w-20');
    document.body.innerHTML = '';
    render(at(sidebar('u2')));
    expect(screen.getByTestId('app-sidebar')).toHaveClass('w-64');
  });

  it('tablet: collapsed by default; expanding does not change the desktop preference', () => {
    setBp('tablet');
    render(at(sidebar()));
    expect(screen.getByTestId('app-sidebar')).toHaveClass('w-20');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('shell.expand') }));
    expect(screen.getByTestId('app-sidebar')).toHaveClass('w-64');
    expect(readSidebarPref('u1', 'tablet')).toBe('expanded');
    expect(readSidebarPref('u1', 'desktop')).toBe('expanded');
  });

  it('still toggles when storage throws', () => {
    setBp('desktop');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    render(at(sidebar()));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('shell.collapse') }));
    expect(screen.getByTestId('app-sidebar')).toHaveClass('w-20');
  });

  it('renders nothing on a phone', () => {
    setBp('phone');
    render(at(sidebar()));
    expect(screen.queryByTestId('app-sidebar')).toBeNull();
  });
});

describe('Sidebar scrolling on short screens', () => {
  it('nav scrolls in both states and the toggle sits outside the scroll list', () => {
    setBp('tablet');
    render(at(<StatefulSidebar viewerId="u1" />));
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(nav.querySelector('.overflow-y-auto')).not.toBeNull();
    const toggle = screen.getByRole('button', { name: i18n.t('shell.expand') });
    expect(nav).not.toContainElement(toggle);
    fireEvent.click(toggle);
    expect(nav.querySelector('.overflow-y-auto')).not.toBeNull();
  });
});

describe('BottomTabBar', () => {
  const bar = (more = true) => (
    <BottomTabBar
      items={ITEMS}
      ariaLabel="Tabs"
      more={more ? { items: MORE, extra: <button>Log out</button> } : null}
    />
  );

  it('is phone only', () => {
    setBp('tablet');
    render(at(bar()));
    expect(screen.queryByTestId('app-tabbar')).toBeNull();
  });

  it('phone: tabs with aria-current and 56 px targets; More opens a sheet with items and extras', () => {
    setBp('phone');
    render(at(bar(), '/admin/reports'));
    const nav = screen.getByTestId('app-tabbar');
    expect(within(nav).getByRole('link', { name: 'Reps' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Dash' })).not.toHaveAttribute('aria-current');
    expect(within(nav).getByRole('link', { name: 'Dash' })).toHaveClass('basis-0');
    fireEvent.click(within(nav).getByRole('button', { name: i18n.t('shell.more') }));
    const dialog = screen.getByRole('dialog', { name: i18n.t('shell.moreTitle') });
    expect(within(dialog).getByRole('button', { name: 'Staffing' })).toHaveClass('min-h-14');
    expect(within(dialog).getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Staffing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the More tab is active when the route is one of its items; without `more` no tab', () => {
    setBp('phone');
    const { unmount } = render(at(bar(), '/admin/staff'));
    expect(screen.getByRole('button', { name: i18n.t('shell.more') })).toHaveClass('text-primary');
    unmount();
    render(at(bar(false)));
    expect(screen.queryByRole('button', { name: i18n.t('shell.more') })).toBeNull();
  });
});

describe('AppShell', () => {
  it('desktop: fixed header, sidebar, scrolling content; no tab bar', () => {
    setBp('desktop');
    render(
      at(
        <AppShell
          header={<span>H</span>}
          sidebar={<StatefulSidebar viewerId="u" />}
          bottomNav={<BottomTabBar items={ITEMS} ariaLabel="Tabs" />}
        >
          <p>page</p>
        </AppShell>,
      ),
    );
    expect(screen.getByTestId('app-header')).toHaveClass('pt-safe');
    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
    expect(screen.queryByTestId('app-tabbar')).toBeNull();
    const content = screen.getByTestId('app-content');
    expect(content).toHaveClass('overflow-y-auto', 'min-h-0');
    expect(content.tagName).toBe('MAIN');
    expect(content.closest('.h-dvh')).not.toBeNull();
  });

  it('phone: tab bar and no sidebar; null bottomNav hides the bar', () => {
    setBp('phone');
    const { rerender } = render(
      at(
        <AppShell
          header="H"
          sidebar={<StatefulSidebar viewerId="u" />}
          bottomNav={<BottomTabBar items={ITEMS} ariaLabel="Tabs" />}
        >
          x
        </AppShell>,
      ),
    );
    expect(screen.queryByTestId('app-sidebar')).toBeNull();
    expect(screen.getByTestId('app-tabbar')).toBeInTheDocument();
    rerender(
      at(
        <AppShell header="H" bottomNav={null}>
          x
        </AppShell>,
      ),
    );
    expect(screen.queryByTestId('app-tabbar')).toBeNull();
  });
});

describe('ScrollArea', () => {
  it('scrolls to the top when resetKey changes (not on mount)', () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as never;
    const { rerender } = render(<ScrollArea resetKey="/a">x</ScrollArea>);
    expect(scrollTo).not.toHaveBeenCalled();
    rerender(<ScrollArea resetKey="/a">x</ScrollArea>);
    expect(scrollTo).not.toHaveBeenCalled();
    rerender(<ScrollArea resetKey="/b">x</ScrollArea>);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    delete (Element.prototype as { scrollTo?: unknown }).scrollTo;
  });

  it('axis and element', () => {
    const { container } = render(
      <ScrollArea as="ul" axis="both">
        <li>a</li>
      </ScrollArea>,
    );
    expect(container.firstElementChild!.tagName).toBe('UL');
    expect(container.firstElementChild).toHaveClass('overflow-auto', 'overscroll-contain');
  });
});

describe('Dialog sheet and bare', () => {
  const wrapDialog = (ui: ReactElement) => <I18nextProvider i18n={i18n}>{ui}</I18nextProvider>;

  it('is a bottom sheet below md and keeps the centred/side layout from md', () => {
    render(
      wrapDialog(
        <Dialog open title="T" onClose={() => {}} footer={<button>ok</button>}>
          body
        </Dialog>,
      ),
    );
    const panel = screen.getByRole('dialog');
    expect(panel).toHaveClass('max-md:rounded-t-3xl', 'max-md:max-h-[92dvh]', 'md:max-w-md');
    expect(panel.parentElement).toHaveClass('max-md:items-end');
    expect(screen.getByText('ok').parentElement).toHaveClass('max-md:[&>button]:flex-1');
  });

  it('sheet variant is 92dvh on phones and slides from the inline-end from md', () => {
    render(
      wrapDialog(
        <Dialog open variant="sheet" title="T" onClose={() => {}}>
          body
        </Dialog>,
      ),
    );
    expect(screen.getByRole('dialog')).toHaveClass('max-md:h-[92dvh]', 'md:rounded-s-3xl');
  });

  it('bare drops the body padding and scrolling', () => {
    const { rerender } = render(
      wrapDialog(
        <Dialog open title="T" onClose={() => {}}>
          <span>child</span>
        </Dialog>,
      ),
    );
    expect(screen.getByText('child').parentElement).toHaveClass('px-6', 'overflow-y-auto');
    rerender(
      wrapDialog(
        <Dialog open bare title="T" onClose={() => {}}>
          <span>child</span>
        </Dialog>,
      ),
    );
    const body = screen.getByText('child').parentElement!;
    expect(body).not.toHaveClass('px-6');
    expect(body).not.toHaveClass('overflow-y-auto');
    expect(body).toHaveClass('flex', 'flex-1', 'min-h-0');
  });
});

describe('Table sticky options', () => {
  it('stickyHeader and stickyFirstColumn add sticky classes with logical start-0', () => {
    const { container } = render(
      <Table stickyHeader stickyFirstColumn>
        <thead>
          <tr>
            <Th>a</Th>
            <Th>b</Th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <Td>1</Td>
            <Td>2</Td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(container.firstElementChild).toHaveClass('overflow-auto');
    expect((container.firstElementChild as HTMLElement).style.maxHeight).toBe('min(70dvh, 48rem)');
    expect(screen.getByText('a')).toHaveClass('sticky', 'top-0', 'bg-ivory');
    expect(screen.getByText('a').className).toContain('[&:first-child]:start-0');
    expect(screen.getByText('1').className).toContain('[&:first-child]:sticky');
  });

  it('plain tables are unchanged', () => {
    const { container } = render(
      <Table>
        <tbody>
          <tr>
            <Td>1</Td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(container.firstElementChild).toHaveClass('overflow-x-auto');
    expect(screen.getByText('1').className).not.toContain('sticky');
  });
});

describe('ListCard, StickyActionBar, Icon', () => {
  it('ListCard exposes the main area as a 56 px button and keeps actions outside it', () => {
    const onClick = vi.fn();
    render(
      <ListCards ariaLabel="items">
        <ListCard
          title="Burger"
          subtitle="Grill"
          trailing="12.00"
          actions={<button>Edit</button>}
          onClick={onClick}
        />
      </ListCards>,
    );
    expect(screen.getByRole('list', { name: 'items' })).toBeInTheDocument();
    const main = screen.getByRole('button', { name: /Burger/ });
    expect(main).toHaveClass('min-h-14');
    fireEvent.click(main);
    expect(onClick).toHaveBeenCalled();
    expect(main).not.toContainElement(screen.getByRole('button', { name: 'Edit' }));
  });

  it('StickyActionBar is sticky, bleeds out of page-pad and is safe-area aware', () => {
    render(
      at(
        <StickyActionBar data-testid="bar">
          <button>Save</button>
        </StickyActionBar>,
      ),
    );
    const bar = screen.getByTestId('bar');
    expect(bar).toHaveClass('sticky', 'bottom-0', 'shadow-bar');
    expect(bar.style.paddingBottom).toContain('--content-safe-bottom');
  });

  it('Icon is decorative and mirrors when directional', () => {
    const { container } = render(
      <>
        <Icon name="chevron" />
        <Icon name="cart" />
      </>,
    );
    const [a, b] = Array.from(container.querySelectorAll('svg'));
    expect(a).toHaveAttribute('aria-hidden', 'true');
    expect(a).toHaveClass('rtl:-scale-x-100');
    expect(b).not.toHaveClass('rtl:-scale-x-100');
  });
});

describe('global CSS and document config', () => {
  const css = readFileSync(resolve(__dirname, '../styles/index.css'), 'utf8');
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
  const vite = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf8');

  it('the document never scrolls and #root fills it', () => {
    expect(css).toMatch(
      /html,\s*body\s*{[^}]*height:\s*100%[^}]*overflow:\s*hidden[^}]*overscroll-behavior:\s*none/,
    );
    expect(css).toMatch(/#root\s*{\s*height:\s*100%/);
  });

  it('has the thin scrollbar, safe-area utilities and page-pad', () => {
    expect(css).toContain('scrollbar-width: thin');
    expect(css).toContain('::-webkit-scrollbar');
    expect(css).toMatch(/@utility pt-safe/);
    expect(css).toMatch(/@utility pb-safe/);
    expect(css).toMatch(/@utility px-safe/);
    expect(css).toContain('.page-pad');
  });

  it('has the print reset so receipt and A4 portals print whole', () => {
    const print = css.slice(css.indexOf('@media print'));
    expect(print).toMatch(/overflow:\s*visible !important/);
    expect(print).toMatch(/height:\s*auto !important/);
    expect(print).toMatch(/#root\s*{\s*height:\s*auto !important/);
  });

  it('viewport meta resizes content and never blocks zoom; manifest orientation is any', () => {
    expect(html).toContain('interactive-widget=resizes-content');
    expect(html).toContain('viewport-fit=cover');
    expect(html).not.toMatch(/maximum-scale|user-scalable/);
    expect(vite).toContain("orientation: 'any'");
  });
});

describe('Dialog stack and focus trap', () => {
  const two = (onOuter: () => void, onInner: () => void) => (
    <I18nextProvider i18n={i18n}>
      <Dialog open title="Outer" onClose={onOuter} footer={<button>outer-ok</button>}>
        <button>outer-a</button>
        <Dialog open title="Inner" onClose={onInner} footer={<button>inner-ok</button>}>
          <button>inner-a</button>
        </Dialog>
      </Dialog>
    </I18nextProvider>
  );

  it('Escape closes only the topmost dialog', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(two(outer, inner));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it('Tab wraps inside the dialog (both directions)', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <button>behind</button>
        <Dialog open title="T" onClose={() => {}} footer={<button>last</button>}>
          <button>first-body</button>
        </Dialog>
      </I18nextProvider>,
    );
    const close = screen.getByRole('button', { name: i18n.t('common.close') });
    const last = screen.getByRole('button', { name: 'last' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('returns focus to the opener on close', () => {
    const Host = ({ open }: { open: boolean }) => (
      <I18nextProvider i18n={i18n}>
        <button>opener</button>
        <Dialog open={open} title="T" onClose={() => {}}>
          x
        </Dialog>
      </I18nextProvider>
    );
    const { rerender } = render(<Host open={false} />);
    screen.getByText('opener').focus();
    rerender(<Host open />);
    expect(screen.getByText('opener')).not.toHaveFocus();
    rerender(<Host open={false} />);
    expect(screen.getByText('opener')).toHaveFocus();
  });
});
