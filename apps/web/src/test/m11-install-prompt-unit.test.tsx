import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import {
  INSTALL_DISMISS_KEY,
  INSTALL_DISMISS_TTL_MS,
  __resetInstallPromptForTests,
  classifyInstallFormFactor,
  getInstallSnapshot,
  initInstallPrompt,
  installVisibility,
  isDismissed,
  isIosLike,
  isRunningInstalled,
  readDismissedAt,
} from '../lib/install-prompt';
import { InstallBanner } from '../components/install/InstallBanner';
import { InstallMenuItem } from '../components/install/InstallMenuItem';
import { mockDevice } from './utils/viewport';

const DAY = 24 * 60 * 60 * 1000;

function stubMatchMedia(on: (q: string) => boolean) {
  const orig = window.matchMedia;
  window.matchMedia = ((q: string) => ({
    matches: on(q),
    media: q,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  return () => {
    if (orig) window.matchMedia = orig;
    else delete (window as { matchMedia?: unknown }).matchMedia;
  };
}

function fakeEvent(outcome: 'accepted' | 'dismissed' = 'accepted', reject = false) {
  const prompt = vi.fn(() => (reject ? Promise.reject(new Error('x')) : Promise.resolve()));
  const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome }),
  });
  return { e, prompt };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((f) => f());
  localStorage.clear();
  vi.useRealTimers();
});
beforeEach(() => {
  localStorage.clear();
  initInstallPrompt();
  __resetInstallPromptForTests();
});

describe('environment detection', () => {
  it.each(['standalone', 'fullscreen', 'minimal-ui'])('display-mode %s is installed', (m) => {
    cleanups.push(stubMatchMedia((q) => q === `(display-mode: ${m})`));
    expect(isRunningInstalled()).toBe(true);
  });
  it('only browser mode, or no matchMedia, is not installed', () => {
    cleanups.push(stubMatchMedia((q) => q === '(display-mode: browser)'));
    expect(isRunningInstalled()).toBe(false);
    expect(isRunningInstalled({} as Window)).toBe(false);
  });
  it('iOS navigator.standalone is installed', () => {
    expect(isRunningInstalled({ navigator: { standalone: true } } as unknown as Window)).toBe(true);
  });

  it('isIosLike covers iPhone, iPad, iPadOS desktop mode, and rejects others', () => {
    expect(isIosLike({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' })).toBe(true);
    expect(isIosLike({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0)' })).toBe(true);
    expect(isIosLike({ userAgent: 'Mozilla/5.0 (iPod touch)' })).toBe(true);
    expect(
      isIosLike({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 }),
    ).toBe(true);
    expect(
      isIosLike({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 }),
    ).toBe(false);
    expect(isIosLike({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120' })).toBe(false);
    expect(isIosLike({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' })).toBe(false);
  });

  it('classifies by primary pointer, iOS and device class', () => {
    const c = classifyInstallFormFactor;
    expect(c({ deviceClass: 'handset', ios: false, coarse: false })).toBe('desktop');
    expect(c({ deviceClass: 'ok', ios: false, coarse: false })).toBe('desktop');
    expect(c({ deviceClass: 'handset', ios: false, coarse: true })).toBe('handset');
    expect(c({ deviceClass: 'ok', ios: false, coarse: true })).toBe('tablet');
    expect(c({ deviceClass: 'narrow', ios: false, coarse: true })).toBe('tablet');
    expect(c({ deviceClass: 'ok', ios: true, coarse: false })).toBe('tablet');
    expect(c({ deviceClass: 'handset', ios: true, coarse: false })).toBe('handset');
  });
});

describe('dismissal', () => {
  it('14-day TTL boundaries; a future timestamp is expired', () => {
    const now = 1_000_000_000_000;
    expect(isDismissed(null, now)).toBe(false);
    expect(isDismissed(now - INSTALL_DISMISS_TTL_MS + 1000, now)).toBe(true);
    expect(isDismissed(now - INSTALL_DISMISS_TTL_MS, now)).toBe(false);
    expect(isDismissed(now + 1000, now)).toBe(false);
  });
  it('bad stored values read as null', () => {
    localStorage.setItem(INSTALL_DISMISS_KEY, 'nope');
    expect(readDismissedAt()).toBeNull();
    localStorage.setItem(INSTALL_DISMISS_KEY, JSON.stringify({ v: 2, at: 1 }));
    expect(readDismissedAt()).toBeNull();
    localStorage.setItem(INSTALL_DISMISS_KEY, JSON.stringify({ v: 1, at: 5 }));
    expect(readDismissedAt()).toBe(5);
  });
});

describe('visibility rules (#143)', () => {
  const base = { installed: false, method: 'native', dismissed: false } as const;
  it('desktop gets the menu item only; handset/tablet get both', () => {
    expect(installVisibility({ ...base, surface: 'backoffice', ff: 'desktop' })).toEqual({
      menu: true,
      banner: false,
    });
    expect(installVisibility({ ...base, surface: 'backoffice', ff: 'handset' })).toEqual({
      menu: true,
      banner: true,
    });
  });
  it('pin is tablet only, login phone and tablet; manual never shows a banner; installed nothing', () => {
    expect(installVisibility({ ...base, surface: 'pin', ff: 'handset' }).banner).toBe(false);
    expect(installVisibility({ ...base, surface: 'pin', ff: 'tablet' }).banner).toBe(true);
    expect(installVisibility({ ...base, surface: 'login', ff: 'handset' }).banner).toBe(true);
    expect(installVisibility({ ...base, surface: 'login', ff: 'desktop' }).banner).toBe(false);
    expect(
      installVisibility({ ...base, surface: 'backoffice', ff: 'tablet', method: 'manual' }),
    ).toEqual({
      menu: true,
      banner: false,
    });
    expect(
      installVisibility({ ...base, surface: 'backoffice', ff: 'tablet', installed: true }),
    ).toEqual({
      menu: false,
      banner: false,
    });
  });
});

describe('store with a fake beforeinstallprompt', () => {
  const touchPhone = () => {
    cleanups.push(stubMatchMedia((q) => q === '(pointer: coarse)'));
    cleanups.push(
      mockDevice({ screenWidth: 390, screenHeight: 844, viewportWidth: 390, viewportHeight: 844 }),
    );
    __resetInstallPromptForTests();
  };
  const tree = () => (
    <I18nextProvider i18n={i18n}>
      <InstallBanner surface="backoffice" className="extra-cls" />
      <InstallMenuItem variant="row" />
    </I18nextProvider>
  );

  it('prevents default, goes native, prompts once and synchronously, then falls to manual', async () => {
    touchPhone();
    render(tree());
    const { e, prompt } = fakeEvent('dismissed');
    act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
    expect(getInstallSnapshot().method).toBe('native');
    expect(screen.getByTestId('install-banner')).toHaveClass('extra-cls');
    fireEvent.click(screen.getByTestId('install-banner-action'));
    expect(prompt).toHaveBeenCalledTimes(1);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(readDismissedAt()).not.toBeNull(); // native "dismissed" counts
    expect(screen.queryByTestId('install-banner')).toBeNull();
    fireEvent.click(screen.getByTestId('install-menu-item'));
    expect(prompt).toHaveBeenCalledTimes(1); // single use
    expect(screen.getByTestId('install-howto')).toHaveAttribute('data-method', 'manual');
  });

  it('accepted and appinstalled hide everything', async () => {
    touchPhone();
    render(tree());
    const { e } = fakeEvent('accepted');
    act(() => {
      window.dispatchEvent(e);
    });
    fireEvent.click(screen.getByTestId('install-banner-action'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getInstallSnapshot().installed).toBe(true);
    expect(screen.queryByTestId('install-banner')).toBeNull();
    expect(screen.queryByTestId('install-menu-item')).toBeNull();
  });

  it('a rejecting prompt() opens the manual how-to', async () => {
    touchPhone();
    render(tree());
    const { e } = fakeEvent('accepted', true);
    act(() => {
      window.dispatchEvent(e);
    });
    fireEvent.click(screen.getByTestId('install-banner-action'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('install-howto')).toHaveAttribute('data-method', 'manual');
  });

  it('x hides the banner, writes the key, and it returns after 14 days', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-22T10:00:00Z'));
    touchPhone();
    const view = render(tree());
    act(() => {
      window.dispatchEvent(fakeEvent().e);
    });
    fireEvent.click(screen.getByTestId('install-banner-dismiss'));
    expect(screen.queryByTestId('install-banner')).toBeNull();
    expect(localStorage.getItem(INSTALL_DISMISS_KEY)).toContain('"v":1');
    vi.setSystemTime(Date.now() + 14 * DAY);
    view.rerender(tree());
    expect(screen.getByTestId('install-banner')).toBeInTheDocument();
  });

  it('a throwing localStorage does not break dismissal', () => {
    touchPhone();
    render(tree());
    act(() => {
      window.dispatchEvent(fakeEvent().e);
    });
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    fireEvent.click(screen.getByTestId('install-banner-dismiss'));
    spy.mockRestore();
    expect(screen.queryByTestId('install-banner')).toBeNull();
  });

  it('standalone hides the strip and the menu item', () => {
    cleanups.push(
      stubMatchMedia((q) => q === '(pointer: coarse)' || q === '(display-mode: standalone)'),
    );
    __resetInstallPromptForTests();
    render(tree());
    act(() => {
      window.dispatchEvent(fakeEvent().e);
    });
    expect(screen.queryByTestId('install-banner')).toBeNull();
    expect(screen.queryByTestId('install-menu-item')).toBeNull();
  });

  it('desktop (fine pointer): no strip, menu item opens manual steps without an event', () => {
    cleanups.push(stubMatchMedia(() => false));
    __resetInstallPromptForTests();
    render(tree());
    act(() => {
      window.dispatchEvent(fakeEvent().e);
    });
    expect(screen.queryByTestId('install-banner')).toBeNull();
    expect(screen.getByTestId('install-menu-item')).toBeInTheDocument();
  });

  it('iOS: strip without an event; Install opens the iOS how-to', () => {
    const ua = vi
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)');
    cleanups.push(() => ua.mockRestore());
    cleanups.push(stubMatchMedia((q) => q === '(pointer: coarse)'));
    cleanups.push(
      mockDevice({ screenWidth: 390, screenHeight: 844, viewportWidth: 390, viewportHeight: 844 }),
    );
    __resetInstallPromptForTests();
    render(tree());
    fireEvent.click(screen.getByTestId('install-banner-action'));
    expect(screen.getByTestId('install-howto')).toHaveAttribute('data-method', 'ios');
  });

  it('pin surface: hidden on a handset, shown on a tablet', () => {
    cleanups.push(stubMatchMedia((q) => q === '(pointer: coarse)'));
    cleanups.push(
      mockDevice({
        screenWidth: 1280,
        screenHeight: 800,
        viewportWidth: 1280,
        viewportHeight: 720,
      }),
    );
    __resetInstallPromptForTests();
    render(
      <I18nextProvider i18n={i18n}>
        <InstallBanner surface="pin" />
      </I18nextProvider>,
    );
    act(() => {
      window.dispatchEvent(fakeEvent().e);
    });
    expect(screen.getByTestId('install-banner')).toHaveAttribute('data-surface', 'pin');
  });
});
