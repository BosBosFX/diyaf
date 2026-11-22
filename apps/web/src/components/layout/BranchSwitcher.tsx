import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/icons';
import { requestLeave } from '../form/unsaved-guard';
import { HEADER_CONTROL } from './header-control';
import { useBreakpoint } from '../../lib/breakpoints';
import { setBranchScope, useBranchScope, useBranches } from '../../lib/branch-scope';
import { useAuthStore } from '../../stores/auth-store';

/**
 * Back-office branch scope (ARCHITECTURE §19.7). A tenant-wide actor with 2+ active branches
 * picks "All branches" or one branch (select on tablet/desktop, chip + bottom sheet on phones);
 * a branch-bound actor sees a read-only chip with its branch; one branch or none → nothing (the
 * single-branch UI is unchanged).
 */
export function BranchSwitcher() {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const scope = useBranchScope();
  const q = useBranches();
  const phone = useBreakpoint() === 'phone';
  const [open, setOpen] = useState(false);
  const nameOf = (b: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? b.nameAr : b.nameEn;
  if (!user || !q.data) return null;

  // A branch-scoped form remounts on a scope change: ask first when something is unsaved (B8).
  const switchTo = async (id: string): Promise<boolean> => {
    if (!(await requestLeave())) return false;
    setBranchScope(id);
    return true;
  };

  if (scope.kind === 'locked') {
    const own = q.data.find((b) => b.id === scope.branchId);
    if (!own) return null;
    return (
      <span
        data-testid="branch-chip"
        title={t('branchScope.locked')}
        className="inline-flex min-h-10 max-w-[9.5rem] items-center rounded-full bg-primary-soft px-4 text-base font-medium text-primary-dark sm:max-w-xs"
      >
        <span className="truncate">{nameOf(own)}</span>
      </span>
    );
  }

  const active = q.data.filter((b) => b.isActive);
  if (active.length < 2) return null;
  const current = scope.kind === 'branch' ? active.find((b) => b.id === scope.branchId) : undefined;
  const label = current ? nameOf(current) : t('branchScope.all');
  const options: { id: string; label: string; sub?: string }[] = [
    { id: 'all', label: t('branchScope.all') },
    ...active.map((b) => ({ id: b.id, label: nameOf(b), sub: b.city ?? undefined })),
  ];
  const value = current ? current.id : 'all';

  if (!phone) {
    return (
      <BranchListbox
        options={options}
        value={value}
        label={label}
        ariaLabel={t('branchScope.label')}
        onPick={(id) => void switchTo(id)}
      />
    );
  }

  return (
    <>
      <button
        type="button"
        data-testid="branch-switcher"
        aria-haspopup="dialog"
        aria-label={`${t('branchScope.label')}: ${label}`}
        onClick={() => setOpen(true)}
        className={`${HEADER_CONTROL} max-w-[8rem] shrink-0 px-3`}
      >
        <span className="truncate">{label}</span>
        <Icon name="chevronDown" className="size-4 text-ink-soft" />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('branchScope.choose')}>
        <ul role="radiogroup" aria-label={t('branchScope.label')} className="flex flex-col gap-1">
          {options.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                role="radio"
                aria-checked={value === o.id}
                onClick={() => {
                  setOpen(false);
                  void switchTo(o.id);
                }}
                className={`flex min-h-14 w-full items-center rounded-2xl px-4 text-start text-lg font-medium focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none ${
                  value === o.id
                    ? 'bg-primary-soft text-primary-dark'
                    : 'text-ink active:bg-primary-soft'
                }`}
              >
                <span className="truncate">{o.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}

/** Desktop/tablet popover listbox (replaces the native select so the list matches the brand). */
function BranchListbox({
  options,
  value,
  label,
  ariaLabel,
  onPick,
}: {
  options: { id: string; label: string; sub?: string }[];
  value: string;
  label: string;
  ariaLabel: string;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const opts = () =>
    Array.from(panelRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);

  useEffect(() => {
    if (!open) return;
    const list = opts();
    (list.find((o) => o.getAttribute('aria-selected') === 'true') ?? list[0])?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const choose = (id: string) => {
    close(true);
    if (id !== value) onPick(id);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.target === triggerRef.current) return;
    const list = opts();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const id = (document.activeElement as HTMLElement | null)?.dataset.value;
      if (id) choose(id);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = e.timeStamp;
      const tp = typed.current;
      tp.text = (now - tp.at > 700 ? '' : tp.text) + e.key.toLowerCase();
      tp.at = now;
      const from = tp.text.length > 1 ? i : i + 1;
      for (let k = 0; k < list.length; k++) {
        const el = list[(from + k) % list.length]!;
        if (el.textContent?.trim().toLowerCase().startsWith(tp.text)) {
          el.focus();
          break;
        }
      }
    }
  };

  return (
    <div ref={wrapRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="branch-switcher"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}: ${label}`}
        onClick={(e) => {
          if (e.detail === 0) setOpen(true);
          else setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`${HEADER_CONTROL} max-w-64`}
      >
        <Icon name="branches" className="size-5 shrink-0 text-ink-soft" />
        <span className="truncate">{label}</span>
        <Icon name="chevronDown" className="size-5 shrink-0 text-ink-soft" />
      </button>
      {open && (
        <div
          ref={panelRef}
          role="listbox"
          data-testid="branch-listbox"
          aria-label={ariaLabel}
          className="absolute start-0 top-[calc(100%+0.5rem)] z-30 max-h-80 w-max min-w-full max-w-80 overflow-y-auto overscroll-contain rounded-2xl border border-line bg-white p-2 shadow-lg"
        >
          {options.map((o, i) => {
            const selected = o.id === value;
            return (
              <div key={o.id} role="presentation">
                <div
                  role="option"
                  tabIndex={-1}
                  aria-selected={selected}
                  data-value={o.id}
                  onClick={() => choose(o.id)}
                  className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 text-start focus-visible:outline-none ${
                    selected
                      ? 'bg-primary-soft text-primary'
                      : 'text-ink hover:bg-ivory focus-visible:bg-ivory active:bg-ivory'
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base leading-snug font-medium">
                      {o.label}
                    </span>
                    {o.sub && (
                      <span className="block truncate text-sm leading-snug text-ink-soft">
                        {o.sub}
                      </span>
                    )}
                  </span>
                  {selected && <Icon name="check" className="size-5 shrink-0" />}
                </div>
                {i === 0 && <div role="separator" className="my-1 h-px bg-line" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
