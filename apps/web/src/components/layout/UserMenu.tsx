import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/icons';
import { InstallMenuItem } from '../install/InstallMenuItem';
import { useBreakpoint } from '../../lib/breakpoints';
import { useAuthStore } from '../../stores/auth-store';
import { logout } from '../../lib/session';
import { HEADER_CONTROL } from './header-control';

const ARABIC = /[؀-ۿ]/;

/** One letter for Arabic names (two joined letters read as a word), first+last initials otherwise. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (!first) return '';
  const a = Array.from(first)[0] ?? '';
  if (ARABIC.test(a)) return a;
  const last = words.length > 1 ? Array.from(words[words.length - 1]!)[0] : '';
  return (a + (last ?? '')).toUpperCase();
}

function Avatar({ name, size }: { name: string; size: 'sm' | 'md' | 'lg' }) {
  const ini = initialsOf(name);
  const cls =
    size === 'lg' ? 'size-12 text-lg' : size === 'md' ? 'size-10 text-base' : 'size-9 text-base';
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full bg-primary-soft leading-none font-bold text-primary-dark ${cls}`}
    >
      {ini || <Icon name="staff" className="size-5" />}
    </span>
  );
}

const ITEM =
  'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-base font-medium text-ink focus-visible:bg-primary-soft focus-visible:outline-none active:bg-primary-soft';
const ROW =
  'flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-lg font-medium text-ink active:bg-primary-soft focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none';

/** Account menu: name + role, language, install, log out. Popover >= 768, bottom sheet below. */
export function UserMenu() {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const phone = useBreakpoint() === 'phone';
  const [open, setOpen] = useState(false);
  const triggerId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const ar = i18n.language === 'ar';
  const name = user ? (ar ? user.nameAr : user.nameEn) : '';
  const nextLang = ar ? 'en' : 'ar';

  const items = () =>
    Array.from(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    if (!open || phone) return;
    if (focusFirst.current) items()[0]?.focus();
    focusFirst.current = false;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, phone]);

  if (!user) return null;

  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const changeLang = () => {
    close();
    void i18n.changeLanguage(nextLang);
  };
  const doLogout = () => {
    close();
    void logout();
  };

  const onTriggerKey = (e: React.KeyboardEvent) => {
    if (phone) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusFirst.current = true;
      setOpen(true);
    }
  };
  const onPanelKey = (e: React.KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      list[list.length - 1]?.focus();
    }
  };

  const langLabel = (
    <span lang={nextLang} className="truncate">
      {t('common.language')}
    </span>
  );

  const trigger = (
    <button
      ref={triggerRef}
      id={triggerId}
      type="button"
      data-testid="user-menu-trigger"
      aria-haspopup={phone ? 'dialog' : 'menu'}
      aria-expanded={open}
      aria-label={t('userMenu.open', { name })}
      onClick={(e) => {
        if (!open && e.detail === 0) focusFirst.current = true; // keyboard activation
        setOpen((o) => !o);
      }}
      onKeyDown={onTriggerKey}
      className={`${HEADER_CONTROL} shrink-0 ${phone ? 'size-12 justify-center px-0' : 'ps-1.5 pe-3'}`}
    >
      <Avatar name={name} size="sm" />
      {!phone && <Icon name="chevronDown" className="size-5 text-ink-soft" />}
    </button>
  );

  if (phone) {
    return (
      <>
        {trigger}
        <Dialog open={open} onClose={() => setOpen(false)} title={t('userMenu.title')}>
          <div data-testid="user-menu" className="flex flex-col">
            <div className="flex items-center gap-3 px-2">
              <Avatar name={name} size="lg" />
              <div className="min-w-0">
                <div className="truncate text-lg leading-snug font-bold text-ink">{name}</div>
                <div className="text-sm text-ink-soft">{t(`roles.${user.role}`)}</div>
              </div>
            </div>
            <div className="my-3 border-t border-line" />
            <div className="flex flex-col gap-1">
              <button type="button" onClick={changeLang} className={ROW}>
                <Icon name="language" />
                {langLabel}
              </button>
              <InstallMenuItem variant="row" onActivate={() => close()} />
              <button type="button" onClick={doLogout} className={ROW}>
                <Icon name="logout" />
                <span className="truncate">{t('common.logout')}</span>
              </button>
            </div>
          </div>
        </Dialog>
      </>
    );
  }

  return (
    <div
      ref={wrapRef}
      className="relative"
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          close(true);
        } else if (e.key === 'Tab' && e.target === triggerRef.current) setOpen(false);
      }}
    >
      {trigger}
      {open && (
        <div
          ref={panelRef}
          role="menu"
          data-testid="user-menu"
          aria-labelledby={triggerId}
          onKeyDown={onPanelKey}
          className="absolute end-0 top-[calc(100%+0.5rem)] z-30 w-72 rounded-2xl border border-line bg-white p-2 shadow-lg"
        >
          <div className="flex items-center gap-3 px-3 py-3">
            <Avatar name={name} size="md" />
            <div className="min-w-0">
              <div className="truncate text-base leading-snug font-bold text-ink">{name}</div>
              <div className="text-sm text-ink-soft">{t(`roles.${user.role}`)}</div>
            </div>
          </div>
          <div className="my-1 h-px bg-line" />
          <button type="button" role="menuitem" onClick={changeLang} className={ITEM}>
            <Icon name="language" className="size-5 text-ink-soft" />
            {langLabel}
          </button>
          <InstallMenuItem variant="menu" onActivate={() => close()} />
          <div className="my-1 h-px bg-line" />
          <button type="button" role="menuitem" onClick={doLogout} className={ITEM}>
            <Icon name="logout" className="size-5 text-ink-soft" />
            <span className="truncate">{t('common.logout')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
