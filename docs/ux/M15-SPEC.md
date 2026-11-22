# M15 spec: back-office UX polish 3 (ux-designer, M15.0)

Date: 2026-11-22 · Built from the code at `ee956ea` (no screenshots, user decision).
Source of truth: [`docs/features/backoffice-ux-polish-3.md`](../features/backoffice-ux-polish-3.md) (criteria A1–D20). Companions: [`DESIGN-SPEC.md`](DESIGN-SPEC.md) (tokens, components), [`M11-SPEC.md`](M11-SPEC.md) (tab bar, KPI tiles).
**Where this spec and DESIGN-SPEC disagree, this spec wins** (DESIGN-SPEC §2, §3, §4, §5.1 and §5.2 point here).

Contents: §0 conventions · §A shell (A1–A7) · §B form kit (B8–B15) · §C Business settings (C16–C19) · §D roll-out (D20) · §E icons · §F copy table · §G file ownership and public APIs · §H notes and decisions.

---

## 0. Conventions used below
- Paths are under `apps/web/src/`. Classes are Tailwind 4. Logical properties only (`ms/me/ps/pe/start/end`, `border-e`, `rounded-s`); never `left/right`.
- `FOCUS` = `focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none` (DESIGN-SPEC §3).
- Breakpoints (`lib/breakpoints.ts`): phone < 768 · tablet 768–1279 (sidebar rail by default) · desktop ≥ 1280 (sidebar expanded by default). `xl` = 1280 = `useBreakpoint() === 'desktop'`.
- Page padding `page-pad`: 16 px (< 768), 24 px (≥ 768). Shared content container: `mx-auto w-full min-w-0 max-w-6xl` (1152 px).
- Every new string is in §F. No `text-xs` in UI; Arabic text that can wrap uses `leading-snug` or `leading-relaxed`.

---

## A. Shell (M15.1)

### A1. Save bar: full-bleed bar, inner row matching the form

**Problem today.** `StickyActionBar` is rendered inside the page, which is inside the `max-w-6xl` container, so its `-mx-[var(--page-pad)]` only reaches the container edge (not the scroll area edge at 1440/1620). Its inner row is `mx-auto max-w-4xl` (centred, 896 px) while the form is `mx-auto max-w-3xl` (768 px), so Save never lines up with the card.

**Fix: the bar renders in a slot owned by `AdminLayout`, outside the container; its inner row rebuilds the page's column geometry.**

`AdminLayout` content (replaces the current `page-pad` block):
```tsx
<ActionBarSlotContext.Provider value={slotEl}>
  <div className="flex min-h-full flex-col">
    <div className="page-pad flex-1">
      <div className="mx-auto w-full min-w-0 max-w-6xl">
        <InstallBanner surface="backoffice" />
        <Outlet />
      </div>
    </div>
    <div ref={setSlotEl} data-testid="action-bar-slot" className="sticky bottom-0 z-10 empty:hidden" />
  </div>
</ActionBarSlotContext.Provider>
<UnsavedGuardHost />            {/* from M15.2, see B8 */}
```
- `min-h-full flex-col` + `flex-1` keep a short page's bar at the bottom of the viewport instead of mid-page.
- The slot is the last child of the scroll region (`#app-content`), so it has exactly the scroll area's width (scrollbar included, the same as the content) and its Tab order comes after the page content.
- `ActionBarSlotContext` (`components/layout/action-bar-slot.ts`): `createContext<HTMLElement | null>(null)`.

`StickyActionBar` (M15.1 owns it):
```
slot present  → createPortal(bar, slot)          (back office)
slot absent   → render inline exactly as today    (tests that render a page alone; nothing else uses it)
bar (outer)   : border-t border-line bg-white/95 backdrop-blur shadow-bar px-4 md:px-6 pt-3
                style paddingBottom: max(0.75rem, var(--content-safe-bottom, 0px))
                (no -mx / -mb / mt-6 any more: the bar is no longer inside page-pad)
container     : mx-auto w-full min-w-0 max-w-6xl            ← the same container as the page
row by layout :
  'form'            → <div className="w-full min-w-0 max-w-3xl">{row}</div>
  'form-with-aside' → <div className="xl:grid xl:grid-cols-[minmax(0,48rem)_20rem] xl:gap-6">
                         <div className="w-full min-w-0 max-w-3xl">{row}</div></div>
  'full'            → <div className="w-full min-w-0">{row}</div>
row           : flex flex-wrap items-center gap-x-3 gap-y-2 (children decide; see B9)
```
- `useToastOffset('above-bar')` stays.
- Portaled content is outside the `<form>` element in the DOM, so **every submit button in the bar carries `form={formId}`** (SaveBar does this, B9). Implicit submission (Enter in a field) still works: a button associated through the `form` attribute is the form's default button.
- The page uses the same three layouts through `FormLayout` (A5), so the bar row and the form column are built from the same classes in the same container. Result:

| Viewport (sidebar) | Content inner | Form column | Bar row | Save end edge = card end edge |
|---|---|---|---|---|
| 1024 (rail 80) | 1024 − 80 − 48 = 896 | 768 | 768 | ✓ |
| 1280 (expanded 256), Settings with preview | 1024 − 48 = 976 | 976 − 24 − 320 = 632 | 632 | ✓ |
| 1440 (expanded) | 1136 | 768 | 768 | ✓ |
| 1620 (expanded) | 1316 → container 1152, centred | 768 from the container start | same | ✓ |
(A desktop scrollbar takes 8 px from both, so it cancels out.) Same in AR (start = right) and EN.
- Focused fields still scroll clear of the bar through the existing `scroll-pb-24` on `#app-content`.

### A2. One brand lockup in the header
- `AppShell` gets an optional `headerStart?: ReactNode`, rendered before the padded header row and only when not phone:
```tsx
<header className="relative z-20 shrink-0 pt-safe {tone classes}">
  <div className="flex min-h-14 items-stretch md:min-h-16">
    {!phone && headerStart}
    <div className="flex min-w-0 flex-1 items-center gap-3 px-safe">{header}</div>
  </div>
</header>
```
  (`px-safe` moves from `<header>` to the inner row. The POS passes no `headerStart`, so it looks the same.)
- `components/layout/HeaderBrand.tsx` (the `headerStart` of `AdminLayout`):
```
root      flex h-full shrink-0 items-center border-e border-line motion-safe:transition-[width]
          expanded : w-64 gap-2.5 ps-7      (ps-7 = aside px-3 + item px-4, so the symbol's start edge = the nav icons' start edge)
          collapsed: w-20 justify-center    (symbol centred over the rail icons)
symbol    <img src="/brand/diyaf-symbol.svg" alt="" class="size-9 rounded-xl">      (36 px)
wordmark  expanded only: <span class="text-xl font-bold leading-none text-primary">{t('app.name')}</span>
```
  The `border-e` of the cell continues the sidebar's `border-e` into the header, so the two read as one column. No link (not in the PRD).
- `Sidebar`: delete the `brand` prop and the brand row. `AdminLayout` stops passing `<Logo size={44}/>`, and the `text-2xl` "ضياف" span in the header is removed.
- **Lift the sidebar state**: `useSidebarState` keeps local session state, so two callers would drift apart after a toggle. `AdminLayout` calls `useSidebarState(user?.id ?? null)` once and passes `expanded` to `HeaderBrand` and `expanded` + `onToggle` to `Sidebar`.
- Phone: unchanged (32 px symbol + page title). The phone never shows the sidebar, so there is still exactly one lockup per screen.

### A3. User menu
**Header contents (inline-start → inline-end)**: tablet/desktop `[HeaderBrand] | spacer · BranchSwitcher · UserMenu`; phone `Logo 32 · page title (flex-1 truncate) · BranchSwitcher · UserMenu`. `LangToggle`, `InstallMenuItem variant="header"`, the name/role block and the header Logout button all leave the header.

**One header-control style** (`components/layout/header-control.ts`, exported const `HEADER_CONTROL`):
`inline-flex min-h-12 items-center gap-2 rounded-2xl border border-line bg-white px-4 text-base font-medium text-ink active:bg-primary-soft` + FOCUS.
- `BranchSwitcher` desktop `<select>`: `HEADER_CONTROL max-w-56` (native arrow kept).
- `BranchSwitcher` phone button: `HEADER_CONTROL max-w-[8rem] px-3` + `<Icon name="chevronDown" className="size-4 text-ink-soft"/>` after the truncated label (was a `rounded-full bg-primary-soft` chip).
- The **read-only** branch chip (`scope.kind === 'locked'`) is information, not a control: it keeps its chip look.
- Phone header row uses `gap-2` (8 px) instead of `gap-3`. At 360: 328 inner − 32 logo − 3 × 8 − 128 branch − 48 avatar = **96 px for the title** («لوحة التحكم» ≈ 90 px fits; longer titles truncate).

**Trigger** (`components/layout/UserMenu.tsx`, `data-testid="user-menu-trigger"`):
```
≥ md : HEADER_CONTROL ps-1.5 pe-3 gap-2     → [avatar 36] [chevronDown size-5 text-ink-soft]
< md : HEADER_CONTROL size-12 justify-center px-0 → [avatar 36]
avatar: grid size-9 place-items-center rounded-full bg-primary-soft text-base font-bold leading-none text-primary-dark   (8.4:1)
aria  : aria-haspopup="menu" (≥ md) | "dialog" (< md), aria-expanded, aria-label = t('userMenu.open', { name })
```
Initials from the name in the UI language (`nameAr` / `nameEn`): split on whitespace; if the first character is Arabic script (U+0600–U+06FF) use **one** letter (the first letter of the first word; two joined Arabic letters read as a word); otherwise the first letter of the first word plus the first letter of the last word, upper-cased ("Sara Al Otaibi" → "SO"). Empty name → `<Icon name="staff" className="size-5"/>`.

**Menu ≥ 768 (popover)**, `data-testid="user-menu"`:
```
wrapper   relative (around the trigger)
panel     role="menu" aria-labelledby=<trigger id>
          absolute end-0 top-[calc(100%+0.5rem)] z-30 w-72 rounded-2xl border border-line bg-white p-2 shadow-lg
identity  (not focusable) flex items-center gap-3 px-3 py-3
            avatar size-10 (same style) · name text-base font-bold leading-snug text-ink truncate · role text-sm text-ink-soft (t(`roles.${role}`))
divider   my-1 h-px bg-line
item      role="menuitem" flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-base font-medium text-ink
          active:bg-primary-soft focus-visible:bg-primary-soft focus-visible:outline-none, Icon size-5 text-ink-soft
items     1. language   Icon language · label t('common.language') («English» in AR, «العربية» in EN), lang attribute of the target language
          2. install    <InstallMenuItem variant="menu"/> (renders nothing when installed: M11 rules unchanged)
          — divider —
          3. logout     Icon logout · t('common.logout')
```
Behaviour: opens on click, Enter, Space or ArrowDown (focus the first item); ArrowUp/ArrowDown cycle, Home/End jump; Escape closes and returns focus to the trigger; Tab closes; a pointerdown outside closes. Choosing any item closes the menu first. Language calls `i18n.changeLanguage(next)`. Logout calls `logout()` (no unsaved prompt, B8). Nothing opens on hover.

**Menu < 768 (sheet)**: the trigger opens `Dialog` (center; it is a bottom sheet below 768) titled `t('userMenu.title')`:
identity row (avatar `size-12`, name `text-lg font-bold`, role `text-sm text-ink-soft`), `border-t border-line my-3`, then rows `flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-lg font-medium text-ink active:bg-primary-soft` + FOCUS, with the same three entries (`InstallMenuItem variant="row"`). No footer.

**More sheet**: the `extra` block (install, user block, `LangToggle`, Logout) is removed; it is now in the user menu. The More sheet only lists pages (A4).

`InstallMenuItem` gets `variant: 'row' | 'header' | 'menu'`; `menu` = the popover item style above with `role="menuitem"`. The `header` variant can be deleted once nothing uses it.

### A4. Sidebar groups and icons
`NAV` in `AdminLayout` gets `group: NavGroup`, where `type NavGroup = 'overview' | 'finance' | 'menu' | 'operations' | 'pinned'`:

| Group | Label AR / EN (`nav.groups.*`) | Items in order |
|---|---|---|
| overview | نظرة عامة / Overview | Dashboard, Reports |
| finance | المالية / Finance | Expenses, Opening balances |
| menu | القائمة / Menu | Menu, Modifiers |
| operations | التشغيل / Operations | Stations, Tables, Staff, Devices, Branches |
| pinned | (no label) | Settings, Help |

Role and tenant filtering stays per item; a group with no visible item renders nothing (a manager sees Overview, Finance with Expenses only, and Help).

Sidebar structure (`components/layout/Sidebar.tsx`):
```
aside   flex shrink-0 select-none flex-col border-e border-line bg-white py-2 (was py-3) + width classes as today
nav     aria-label=shell.navLabel, flex min-h-0 flex-1 flex-col
  groups    min-h-0 flex-1 overflow-y-auto overflow-x-hidden flex flex-col
    group   role="group" aria-labelledby=<label id> data-testid={`sidebar-group-${id}`}
      label  expanded : <div id class="px-4 pb-1 pt-3 text-sm font-medium leading-5 text-ink-soft"> (first group: pt-1)
             collapsed: <div id class="sr-only"> + <div aria-hidden class="mx-auto my-2 h-px w-8 bg-line"> (none before the first group)
      items  flex flex-col (no gap between items; the 48 px pills are the rhythm)
  pinned    mt-1 border-t border-line pt-1 flex flex-col   (Settings, Help; never scrolls away)
toggle  the existing collapse button, mt-1 (outside nav, unchanged otherwise)
```
Item styles are unchanged (`min-h-12 rounded-2xl`, active `bg-primary text-white`, rail tooltip). No uppercase or letter-spacing on labels (Arabic rule; English matches).
Height: an owner's full sidebar needs about 830 px. At 1440 × 900 (836 px under the header) it fits. At 1280 × 800 the groups area scrolls by about 90 px; the pinned Settings and Help stay visible.

**Phone More sheet** (`BottomTabBar`): `more.items` render grouped in the same order: for each group with remaining items, a label `px-4 pb-1 pt-3 text-sm font-medium text-ink-soft` (first: `pt-0`), then the existing 56 px rows. Pinned items come last after `my-2 h-px bg-line`, with no label. Tabs and the bar itself keep the M11 behaviour.

Icons: §E (Opening balances, Stations and Modifiers get their own shapes).

### A5. Start-aligned form pages
`components/layout/FormLayout.tsx` (M15.1), used by every form page:
```tsx
export type FormLayoutKind = 'form' | 'form-with-aside' | 'full';
<FormLayout kind="form">            → <div className="w-full min-w-0 max-w-3xl">{children}</div>
<FormLayout kind="form-with-aside" aside={node}>
  → <div className="grid gap-6 xl:grid-cols-[minmax(0,48rem)_20rem] xl:items-start">
       <div className="w-full min-w-0 max-w-3xl">{children}</div>
       <aside className="hidden xl:block xl:sticky xl:top-0">{aside}</aside>
     </div>
<FormLayout kind="full">            → <div className="w-full min-w-0">{children}</div>
```
- No `mx-auto` anywhere: the form starts at the container's start edge (right in AR, left in EN), the same x as list pages.
- The class strings live in one module (`components/layout/form-layout.ts`) and `StickyActionBar` imports them, so the page and the bar can't drift.
- `PageHeader` on form pages sits **outside** `FormLayout`, directly in the container (no `mx-auto max-w-3xl` wrapper). The title starts at the same x as on list pages.
- Remove `mx-auto max-w-3xl` from `SettingsPage` (M15.3) and the own-branch view of `BranchesPage` (M15.4).

### A6. Tenant-wide pages note
`PageHeader` gets `scopeNote?: string`. When set, it renders under the subtitle:
```
<p data-testid="scope-note" class="mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-sand-soft px-3 text-sm font-medium text-ink">
  <Icon name="branches" className="size-4 text-primary"/> {scopeNote}
</p>
```
Contrast: ink on sand-soft 12.3:1. The page decides whether to show it: Settings passes `t('shell.appliesToAllBranches')` only when the tenant has **2 or more active branches**, which is exactly when the header branch switcher is visible. With one branch the note is noise. The branch switcher stays in the header.

### A7. Loading skeletons
- `Skeleton` (`components/ui/Skeleton.tsx`): add `motion-reduce:animate-none`.
- New `FormSkeleton` in the same file, `{ cards?: number = 2 }`:
```
root  role="status" aria-label=t('app.loading') data-testid="form-skeleton" flex flex-col gap-6
card  rounded-3xl border border-line bg-white p-5 sm:p-6
  head  mb-5 flex items-center gap-3 : Skeleton size-10 rounded-full · column gap-2: Skeleton h-5 w-40 rounded-lg, Skeleton h-4 w-64 max-w-full rounded-lg
  body  grid gap-4 md:grid-cols-2 : fields (4 in the first card, 2 in the others), each flex flex-col gap-2: Skeleton h-4 w-28 rounded-lg + Skeleton h-12 rounded-2xl
```
- `LoadState` / `LoadSkeleton` (`features/admin/shared.tsx`): `skeleton?: 'kpis' | 'rows' | 'cards' | 'form'`. **The default becomes breakpoint-aware: `'cards'` on phone, `'rows'` otherwise**, so every list page gets the right shape with no call-site change. `'form'` renders `FormSkeleton`.
- Call sites that pass `'form'`: Settings (M15.3, wrapped in `FormLayout kind="form"`), own-branch view and Opening balances (M15.4). Dashboard (`kpis`) and Expenses (explicit) stay as they are.

---

## B. Shared form kit (M15.2)

### B8. Unsaved-changes guard
**React Router allows one active blocker** (only the last registered `useBlocker` is consulted). So there is **one host** and many registrations:
- `components/form/unsaved-guard.tsx` keeps a module registry of guards (`{ isDirty(): boolean }`), plus one `bypassNext` flag.
- `UnsavedGuardHost` (mounted once by `AdminLayout`, A1) calls `useBlocker(fn)` and renders the confirm dialog for both blocked navigations and programmatic `confirmLeave()` requests.
- `useUnsavedGuard(dirty)` registers while mounted, keeps `dirty` in a ref synced in `useLayoutEffect`, and adds a `beforeunload` listener while dirty (`e.preventDefault(); e.returnValue = ''`). The browser shows its own native prompt.

**Blocker function** (reads refs and stores, never render-time values):
```
block = anyGuardDirty()
     && !consume(bypassNext)
     && useAuthStore.getState().user !== null                       // logout / session expiry → never prompt
     && !/^\/(login|device-revoked|blocked)(\/|$)/.test(next.pathname)
     && (next.pathname !== current.pathname || next.search !== current.search)   // hash-only changes pass
```
Covers sidebar, tab bar, More sheet, back/forward buttons (POP) and any `navigate()`.

**When not to prompt**
1. The form is clean (`dirty === false`).
2. After a successful save: the form calls `form.commit()` (B11), so it is clean. If the same handler navigates or closes right away, call `guard.bypass()` first; the ref only updates after the next render.
3. After Discard (`form.reset()`).
4. Logout and session expiry: no user in the auth store, or the target is `/login`, `/device-revoked` or `/blocked/*`. `beforeunload` is also skipped when there is no user.
5. The language toggle (no navigation; the state survives).
6. **Sheet forms**: their own **Cancel** button closes without asking (it is an explicit discard, like Discard). Backdrop, Escape and × on a dirty sheet **do** ask (see `Dialog guard`, below).

**Dialog** (center `ConfirmDialog`, `data-testid="unsaved-dialog"`, nested correctly over a sheet):
| Part | AR | EN |
|---|---|---|
| title | تغييرات غير محفوظة | Unsaved changes |
| body | لديك تغييرات غير محفوظة. هل تريد المغادرة؟ | You have unsaved changes. Leave without saving? |
| confirm (`danger`, inline-end) | مغادرة | Leave |
| cancel (`outline`) | البقاء | Stay |
Escape and backdrop = Stay (`blocker.reset()`). Leave = `blocker.proceed()` (or resolve `true`). Because Leave throws edits away, it follows DESIGN-SPEC §5.8 for destructive confirms.

**Sheet forms**: `Dialog` gets `guard?: UnsavedGuard`. When `guard?.dirty`, backdrop, Escape and × call `guard.confirmLeave().then(ok => ok && onClose())`. Without `guard`, nothing changes (POS untouched).

**Context switches that are not navigation**: `requestLeave(): Promise<boolean>` resolves `true` at once when nothing is dirty; otherwise it shows the same dialog. `BranchSwitcher` calls it before `setBranchScope` (wired in M15.4, because a branch-scoped form such as Opening balances remounts on a scope change).

### B9. Save states and Discard (`components/form/SaveBar.tsx`, inside `StickyActionBar`)
Row content (A1 gives the geometry):
```
status   data-testid="save-status" aria-live="polite" flex min-w-0 flex-1 items-center gap-2 text-base leading-snug
         clean : <Icon check size-5 text-primary/> «كل التغييرات محفوظة» / "All changes saved"   text-ink-soft
         dirty : <span aria-hidden class="size-2 shrink-0 rounded-full bg-sand"/> «لديك تغييرات غير محفوظة» / "You have unsaved changes"   font-medium text-ink
         saving: «جارٍ الحفظ…» (common.saving)  text-ink-soft
actions  flex shrink-0 gap-3  (max-md: w-full, [&>button]:flex-1 when dirty)
         Discard  data-testid="discard-button" variant="outline" md:min-w-28   only when dirty (disabled while saving)
                  → form.reset(): back to the last saved values, no confirmation, errors cleared; the button then unmounts, so move focus to the form's first field
         Save     type="submit" form={formId} variant="primary" md:min-w-40
                  disabled when clean (neutral style, B10) · busy while saving (B10) · enabled when dirty
error    the existing <SaveError/> (Alert with Retry / Reload) renders as a full-width first row above status/actions (basis-full)
```
- Phone: when dirty, `status` takes `max-md:basis-full` (status line, then a row with Discard and Save at equal widths). When clean, it is one row (status + Save `min-w-32`).
- `secondary?: ReactNode` replaces Discard when a page needs a different exit (Opening balances "Cancel" while correcting: `outline`, always enabled, no prompt).
- `saveLabel?: string` (Opening balances keeps its "Save correction" / "Save changes" labels).
- Unchanged from M6: toast on success (`toast.success`), toasts sit above the bar, error inside the bar, Retry for network errors and Reload for version conflicts.
- Sheet forms keep their `Dialog` footer (Cancel `outline` + Save `primary`): no status text and no Discard (Cancel already discards). Save there is disabled only while busy.

### B10. Disabled and busy buttons (amends DESIGN-SPEC §5.1)
Remove `disabled:opacity-50` from the base. `Button` computes `neutral = disabled && !busy` and applies one of:
| Variant | Disabled (neutral) classes |
|---|---|
| primary, secondary, danger | `bg-line text-ink-soft` (4.2:1; disabled controls are exempt from contrast rules, but this stays legible) |
| outline, danger-outline | `border border-line bg-white text-ink-soft` |
| ghost, danger-ghost | `bg-transparent text-ink-soft` |
plus `cursor-not-allowed` and no `active:` change.
New prop `busy?: boolean`: sets `disabled` + `aria-busy="true"`, **keeps the variant's normal colours** (a saving Save stays green, not grey), adds `cursor-wait`, and prepends `<span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin"/>`. The caller still passes the `…ing` label (`common.saving`). The width is kept by the bar's `min-w-*`.

### B11. Validation timing
**Per-field state machine** (`useFieldErrors`, used inside `useForm`):
```
states  QUIET (initial)  |  ARMED
events  CHANGE(f)  → edited.add(f); serverError[f] cleared; state unchanged
        BLUR(f)    → if !edited.has(f): nothing            (tabbing through an untouched field never shows an error)
                     else if liveError[f]: ARMED
                     else: QUIET
        SUBMIT     → every field with liveError → ARMED; then focus the first invalid field (below)
        SERVER(m)  → serverError = m (from serverFieldErrors); those fields → ARMED
        RESET / COMMIT → all QUIET, edited and serverError cleared
visible(f) = serverError[f] ?? (state(f) === ARMED ? liveError[f] ?? null : null)
```
- `liveError` is the form's own `validate(values)` (shared zod schemas through `fieldErrors` / `validateField`), recomputed every render. That is why an armed error clears **live** as soon as the value becomes valid, and never appears while typing in a QUIET field.
- **Focus first invalid** on SUBMIT: after the next paint (`requestAnimationFrame`), `formRef.current.querySelector('[aria-invalid="true"]')` (DOM order), then `el.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })` and `el.focus({ preventScroll: true })`. `block: 'center'` keeps it clear of the sticky bar. Controls without `aria-invalid` (image, side toggles, row lists) put `aria-invalid` on their focusable element or a `data-invalid` wrapper with `tabIndex={-1}`.
- Settings today shows VAT/CR errors while typing (`vatError`/`crError`). That behaviour goes away.
- `NameFields` (`features/admin/shared.tsx`) gets an optional `onBlur?: (field: 'nameAr' | 'nameEn') => void` (M15.4).

### B12. Arabic-Indic digits and pasted spaces (`lib/digits.ts`)
```
toLatinDigits(s)   U+0660–0669 (٠–٩) and U+06F0–06F9 (۰–۹) → 0–9
IGNORABLE          /[\s‎‏؜‪-‮⁦-⁩]/g   (all whitespace incl. NBSP and thin space; bidi marks)
DASHES             /[-‐-―−]/g
```
| Kind | Steps (in order) | Used for (maxDigits) |
|---|---|---|
| `id` | latin → remove everything that is not 0–9 → `slice(0, maxDigits)` | VAT (15), CR (10), building no. (4), postal code (5), additional no. (4), expense supplier VAT (15) |
| `integer` | latin → remove everything that is not 0–9 → `slice(0, maxDigits)` | sort order (7), table capacity (3), modifier min/max (2), staff PIN (6) |
| `decimal` | latin → `٫` (U+066B) → `.` → remove IGNORABLE → keep the rest, **including `,` and `٬`** (U+066C), so `parseSarToHalalas` / validation rejects them; "12,50" is an error, never 1250 SAR (amended in M15.6, review major #1) | percentages, `MoneyInput` (all prices, deltas, expense amounts, opening balances) |
| `phone` | latin → remove IGNORABLE, DASHES, `(`, `)`, `.` → keep one `+` only at index 0 → keep the rest | branch phone |
| none | unchanged | names, footers, descriptions, SKU, reference, email, **password** (never touch) |

- **When**: on every change (typing and paste). `Input` normalises in place before calling the caller's `onChange`: compute `next`, set `e.target.value = next`, restore the caret to (number of kept characters before the old caret), then call `onChange(e)`. The caller's state is already normalised, and so is the API payload.
- **The length limit applies after normalisation**: when `normalize` is set, `Input` does **not** pass `maxLength` to the DOM (the browser would cut a pasted "300 000 000 000 003" to "300 000 000 000" first). It uses `maxDigits` instead. Pasting "300 000 000 000 003" or "٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣" gives `300000000000003` (valid).
- `MoneyInput` applies `decimal` itself before `parseSarToHalalas`.
- `inputMode` stays as today (`numeric`, `decimal`, `tel`).
- The POS copy (`features/pos/cart/validate.ts toLatinDigits`) is out of scope and stays.

### B13. Input border contrast (new token)
`styles/index.css` `@theme`: **`--color-line-strong: #8c8473`** (warm grey, the hue of `line`).
Measured: **3.71:1 on white**, 3.41:1 on ivory (inputs inside sheets), 3.17:1 on primary-soft. All ≥ 3:1 (WCAG 1.4.11).
- `controlClass` (`FormField.tsx`): `border-line-strong` is the default border (remove the per-component `border-line`): `Input`, `Textarea`, `Select`, `MoneyInput`, `Field`.
- Focus `border-primary ring-2 ring-primary/30` (unchanged). Error `border-danger` (unchanged). Disabled: `disabled:border-line disabled:bg-ivory disabled:text-ink-soft`.
- Cards, dividers, tables, chips, header controls and the debit/credit toggle keep `line`.

### B14. Logo / image upload (`ImageUpload`)
New optional props: `hint?: string` (default `t('image.hint')`), `note?: string` (shown under the control when set).
**Filled** (value set): the current row, except that the preview box is `border border-line bg-white` (no `bg-primary-soft`) and the image is **`object-contain`** (whole logo, never cropped). Sizes unchanged (`size-20`; `wide` = `h-20 w-32`). Change (`outline`) and Remove (`danger-ghost`) unchanged. Dropping a file on the filled card also replaces the image (same drag-over style).
**Empty**: one drop zone; the whole zone is the button.
```
<button type="button" data-testid="drop-zone" aria-describedby=<hint id>
  class="flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center + FOCUS">
  image glyph (existing inline svg) 32 px, text-ink-soft
  line 1  text-base font-medium text-ink : t('image.dropPrompt')
  line 2  text-sm text-ink-soft          : hint
```
| State | Zone classes | Content |
|---|---|---|
| idle | `border-sand bg-sand-soft/40 active:bg-sand-soft` | as above |
| drag-over (`dragenter`/`dragover` with files; `preventDefault`) | `border-primary bg-primary-soft` | line 1 = `t('image.dropActive')` |
| uploading | `border-sand bg-sand-soft/40 cursor-wait`, `aria-busy`, clicks ignored | spinner (B10 spinner) + `t('common.uploading')` |
| error | `border-danger bg-white` | idle content; the existing `role="alert"` error line under the zone |
- Click, Enter or Space opens the hidden file input. A drop takes only the first file and runs the existing `pick(file)` (`uploadImage` already checks type and size).
- `note` renders under the zone or the filled row: `mt-2 flex items-start gap-1.5 text-sm text-ink-soft` with the info glyph (Alert `info` icon at 16 px). Settings passes `t('image.logoSaveNote')` only when `logoUrl` differs from the saved value. The sheet forms (items, categories) pass `t('image.saveNote')` under the same condition.
- Settings passes `hint={t('image.logoHint')}` («… PNG بخلفية شفافة يُطبع أفضل» / "…, transparent PNG prints best").

### B15. Input suffixes and counters
- `Input` gets `suffix?: ReactNode` (rendered like `MoneyInput`'s currency: `pointer-events-none absolute inset-y-0 end-4 flex items-center text-base text-ink-soft`, `aria-hidden`; the input gets `pe-12`) and `width?: 'full' | 'xs'`. `'xs'` swaps `w-full` for `w-32` (128 px) in `controlClass`; the label stays full width above.
  - Percent fields: `suffix="%"`, `width="xs"`, `dir="ltr"`, `normalize="decimal"`. With `rtl:text-end` the number sits next to the `%` (`15 %` reads right-aligned in AR). Labels lose their "(%)" (§F).
- `Textarea`: whenever `maxLength` is set, show a counter. `rows` is a prop (default 3).
```
under the field: mt-1 flex items-start gap-3
  hint or error : min-w-0 flex-1 (existing styles)
  counter       : id=`${id}-count` ms-auto shrink-0 text-sm tabular-nums, <bdi dir="ltr">{len}/{max}</bdi>
                  text-ink-soft; at len === max: text-ink font-medium
aria-describedby = hint/error id + counter id; the counter has an sr-only prefix t('form.counterLabel', { count, max })
```
  `len` is `value.length` (UTF-16 units, the same unit as `maxLength` and the server's 300-char limit).

---

## C. Business settings (M15.3)

### C16. Sections
Page:
```
PageHeader  title t('settings.title') · subtitle t('settings.subtitle') · scopeNote (A6, ≥ 2 active branches)
            actions (only when useBreakpoint() !== 'desktop'): <Button variant="outline" data-testid="preview-open"><Icon receipt size-5/>{t('settings.previewOpen')}</Button>
FormLayout  kind="form-with-aside", aside = <SettingsPreview/> (C19)
  <form id="settings-form" ref={form.formRef} noValidate class="flex flex-col gap-6">
    SectionCard identity · SectionCard tax · SectionCard receipt · SectionCard rules
  </form>
  existing Branches card (unchanged copy) after the form
SaveBar     formId="settings-form" layout="form-with-aside" dirty saving onDiscard error=<SaveError …/>   (+ useUnsavedGuard(form.dirty) in the page)
Loading     <FormLayout kind="form"><LoadState skeleton="form" …/></FormLayout>
```
`components/ui/SectionCard.tsx` (new, M15.3):
```
<section aria-labelledby={titleId} class="rounded-3xl border border-line bg-white p-5 sm:p-6">
  <header class="mb-5 flex items-start gap-3">
    <span aria-hidden class="grid size-10 shrink-0 place-items-center rounded-full bg-sand-soft text-primary"><Icon name={icon} className="size-5"/></span>   (5.7:1)
    <div class="min-w-0">
      <h2 id={titleId} class="text-xl font-bold leading-snug text-ink">{title}</h2>
      <p class="mt-0.5 text-sm leading-relaxed text-ink-soft">{description}</p>
    </div>
  </header>
  <div class="flex flex-col gap-4">{children}</div>
</section>
```
| Section | Icon | Title / description (§F keys) | Fields |
|---|---|---|---|
| Identity | `idCard` | `settings.identityTitle` / `identityDesc` | nameAr · nameEn (`grid gap-4 md:grid-cols-2`) · logo (`ImageUpload shape="wide" hint=logoHint note`) |
| Tax registration | `taxDoc` | `settings.taxTitle` / `taxDesc` | VAT (`normalize="id" maxDigits={15}`, hint `settings.vatHint`) · CR (`normalize="id" maxDigits={10}`, hint `settings.crHint`), 2 columns at md |
| Receipt | `receipt` | `settings.receiptTitle` / `receiptDesc` | footer AR · footer EN (C17), 2 columns at md |
| Cashier rules | `shieldCheck` | `settings.rulesTitle` / `rulesDesc` | discount threshold (`suffix="%" width="xs" normalize="decimal"`, hint `settings.discountHint`) |
One page-level Save covers the four sections (the existing single `tenant` payload).

### C17. Receipt footers
`Textarea rows={2} maxLength={300}` (the server limit `nullableText(300)` is the smaller one, so the counter reads `0/300`), `hint={t('settings.footerHint')}`, the counter from B15. AR field `dir="rtl" lang="ar"`, EN field `dir="ltr" lang="en"`.

### C18. Title and menu label match
`nav.settings` becomes «إعدادات المنشأة» / "Business settings", the same as `settings.title`. Both fit: about 115 px in a 164 px expanded item and about 125 px in EN. Help chapters that say «الإعدادات» are docs-writer follow-up.

### C19. Live receipt preview
**Sample model** (`features/admin/settings/sample-receipt.ts`): `buildSampleReceipt(input): ReceiptModel` calls the real **`buildReceiptModel`** from `@diyaf/shared` with a typed fixture, so labels, address formatting and the layout match production exactly. `Receipt80mm` is used unchanged.
- From the form (live, every render): `invoice.sellerName = nameAr || '—'`, `tenant.nameEn = nameEn || '—'`, `invoice.sellerVatNumber = vatNumber || '—'`, `tenant.crNumber`, `tenant.logoUrl`, `tenant.receiptFooterAr/En`, `tenant.timezone` (from the loaded settings).
- Branch: the switcher's branch when the scope is one branch, otherwise the first active branch in `useBranches()` order. With none, `nameAr/nameEn = '—'` and no address.
- Fixed sample order (takeaway), cashier = the signed-in user's `nameAr`/`nameEn`, `issuedAt` = the time the page mounted (whole seconds), device code **`P00`** (never a real code; real ones start at P01) → invoice `P00-000001`, order `P00-1`, `qrBase64` = base64 of the ASCII text `DIYAF-PREVIEW` (scans as plain text, not as a ZATCA TLV).

| # | Line (AR / EN, from `settings.sample.*` via `i18n.getFixedT('ar'/'en')`) | Qty | Unit | Gross |
|---|---|---|---|---|
| 1 | شاورما دجاج / Chicken shawarma, modifier جبنة إضافية / Extra cheese (+2.00) | 2 | 18.00 + 2.00 | 40.00 |
| 2 | قهوة عربية / Arabic coffee | 1 | 12.00 | 12.00 |
| 3 | كنافة / Kunafa | 1 | 18.00 | 18.00 |
Line VAT/net come from `splitVatInclusive` per line (never typed by hand): expected VAT 5.22 + 1.57 + 2.35 = **9.14**, net **60.86**, total **70.00**. Payment: cash 70.00, tendered 100.00, change 30.00.

**≥ 1280 (inline aside)**, `SettingsPreview` (`features/admin/settings/SettingsPreview.tsx`), `data-testid="receipt-preview"`:
```
aside content  flex flex-col gap-3 (the aside itself is xl:sticky xl:top-0, A5)
  head   flex items-center gap-2: <h2 id class="text-base font-bold text-ink">{t('settings.previewTitle')}</h2>
  paper  relative mx-auto w-[80mm] max-w-full rounded-2xl border border-line bg-white py-4 shadow-sm
         max-h-[calc(100dvh-16rem)] overflow-y-auto overscroll-contain      (header 64 + bar ≈ 76 + paddings)
         <div aria-hidden="true"><Receipt80mm model={sample}/></div>
         watermark: pointer-events-none absolute inset-0 grid place-items-center overflow-hidden
                    <span class="-rotate-[30deg] select-none text-6xl font-bold text-ink/10">{t('settings.previewTitle')}</span>
  note   text-sm leading-relaxed text-ink-soft  t('settings.previewNote')
```
- The receipt is `aria-hidden` (a visual aid; the note explains what it is). It updates on every keystroke; no debounce is needed (a pure layout of about 60 nodes).
- The receipt applies its own print filter to the logo (grayscale + contrast), so the owner sees the logo as it will print.

**< 1280**: the header button (C16) opens `Dialog variant="sheet"` titled `t('settings.previewSheetTitle')`; the body is `note` + `paper` (no `max-h`, the sheet scrolls); no footer. On phones it is a bottom sheet (92 dvh). The sheet reads the same live form values.

---

## D. Roll-out (M15.4)

### D20. Per-form checklist
Legend: **G** `useUnsavedGuard` · **S** `SaveBar` (page forms) or Dialog `guard` (sheets) · **T** validation timing (`useForm` / `useFieldErrors`, `onBlur`, `form.submit()` focus) · **N** digit normalisation · **I** image (`hint`/`note`) · **C** textarea counter · **L** `FormLayout` / skeleton.

| File | Form | Container | Apply |
|---|---|---|---|
| `features/admin/ItemForm.tsx` | item | sheet | G, Dialog `guard`, T, I (`image.saveNote`), C (descriptions 500); price via `MoneyInput` (N built in) |
| `features/admin/CategoriesPanel.tsx` (`CategoryForm`) | category | sheet | G, guard, T, I, N sort order `integer`/7 |
| `features/admin/ModifiersPage.tsx` (`GroupForm`) | modifier group | sheet | G, guard, T, N min/max `integer`/2 |
| `features/admin/ModifiersPage.tsx` (`ModifierEditor`) | modifier (inline in a card) | inline form with its own buttons | G (no bar), T; price delta via `MoneyInput` |
| `features/admin/shared.tsx` (`NameSortDialog`, `NameFields`) | **station** (`StationsPage`) and floor area | sheet | G, guard, T, N sort order `integer`/7; `NameFields` `onBlur` |
| `features/admin/FloorPage.tsx` (`TableForm`) | table | sheet | G, guard, T, N capacity `integer`/3 |
| `features/admin/StaffPage.tsx` (`StaffForm`) | staff | sheet | G, guard, T, N PIN `integer`/6 (password untouched) |
| `features/admin/BranchForm.tsx` | branch | sheet **and** inline (own branch) | G; sheet: guard; inline: `SaveBar layout="form"`; T; N building `id`/4, postal `id`/5, additional `id`/4, phone `phone` |
| `features/admin/BranchesPage.tsx` | own-branch page | page | L (`FormLayout kind="form"`, no `mx-auto`), `LoadState skeleton="form"` |
| `features/expenses/ExpenseForm.tsx` | expense | sheet | G, guard, T, N supplier VAT `id`/15; amount via `MoneyInput` |
| `features/opening-balances/OpeningBalanceForm.tsx` | opening balances | page | G, `SaveBar layout="full" saveLabel=… secondary={Cancel when correcting}`, T (row errors put `aria-invalid` on the row's Select), amounts via `MoneyInput` |
| `features/opening-balances/OpeningBalancesPage.tsx` | opening balances page | page | L (`FormLayout kind="full"`), `LoadState skeleton="form"` |
| `components/layout/BranchSwitcher.tsx` | (context switch) | header | `await requestLeave()` before `setBranchScope` (desktop select: on `change`, revert the select's value if refused) |

- No page keeps a private save bar, timing logic or digit handling: delete `vatError`/`crError`-style ad-hoc checks and the per-form `submitted/touched` sets.
- **Device**: the back office has no device form (`DevicesPage` only has confirm dialogs). `/device-setup` (`features/auth/RegisterDevice.tsx`, auth shell) gets the new input border and disabled style automatically; no kit roll-out is needed there.
- Sheet forms: Save keeps `disabled={busy}` → `busy={busy}` (B10).

---

## E. Icons (`components/ui/icons.tsx`, M15.1 adds all of them)
24 × 24 viewBox, stroke 1.8, round caps and joins (unchanged renderer).

| IconName | Shape | Paths |
|---|---|---|
| `openingBalances` (new) | balance scale | `'M12 4v16'`, `'M8 20h8'`, `'M4 7h16'`, `'M4 7l-2.5 6a2.5 2.5 0 0 0 5 0z'`, `'M20 7l-2.5 6a2.5 2.5 0 0 0 5 0z'` |
| `stations` (changed, was a padlock) | chef's hat | `'M6 14a4 4 0 0 1 1.1-7.8 5 5 0 0 1 9.8 0A4 4 0 0 1 18 14'`, `'M6 14v6h12v-6'`, `'M6 17h12'` |
| `modifiers` (changed, was a plus) | checklist (choices) | `'M10 6h10'`, `'M10 12h10'`, `'M10 18h10'`, `'M4 6l1.5 1.5L8 5'`, `'M4 12l1.5 1.5L8 11'`, `'M4 18l1.5 1.5L8 17'` (**mirrored** in RTL) |
| `language` (new) | globe | `'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'`, `'M3.5 9h17'`, `'M3.5 15h17'`, `'M12 3c-2.5 2.5-3.5 5.5-3.5 9s1 6.5 3.5 9'`, `'M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9'` |
| `logout` (new) | door frame + arrow out | `'M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3'`, `'M16 8l4 4-4 4'`, `'M20 12H10'` (**mirrored**) |
| `chevronDown` (new) | chevron down | `'M6 9l6 6 6-6'` |
| `idCard` (new) | ID card | `'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'`, `'M9 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'`, `'M6 16a3 3 0 0 1 6 0'`, `'M15 9h3'`, `'M15 13h3'` |
| `taxDoc` (new) | document with % | `'M6 3h9l4 4v14H6z'`, `'M15 3v4h4'`, `'M9.5 16.5l5-5'`, `'M9 11.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0'`, `'M13 16.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0'` |
| `receipt` (new) | receipt with torn edge | `'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z'`, `'M9 8h6'`, `'M9 12h6'`, `'M9 16h3'` |
| `shieldCheck` (new) | shield + check (approval) | `'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z'`, `'M9 12l2 2 4-4'` |
Unchanged: dashboard, reports, expenses, menu (fork and knife), tables, staff, devices, branches, settings (sliders; now unique), help, `addSquare` (keeps the square-plus for the install how-to).
`MIRRORED` = `chevron`, `back`, `modifiers`, `logout`.
Nav mapping: Opening balances → `openingBalances` (no longer `reports`).

---

## F. Copy table (new or changed keys)
Owner = the task that adds the key to **both** locale files (§G explains why M15.1 adds them all up front).

| Key | AR | EN | Used by |
|---|---|---|---|
| `nav.groups.overview` | نظرة عامة | Overview | M15.1 |
| `nav.groups.finance` | المالية | Finance | M15.1 |
| `nav.groups.menu` | القائمة | Menu | M15.1 |
| `nav.groups.operations` | التشغيل | Operations | M15.1 |
| `nav.settings` (changed) | إعدادات المنشأة | Business settings | M15.1 (C18) |
| `userMenu.open` | قائمة الحساب: {{name}} | Account menu: {{name}} | M15.1 |
| `userMenu.title` | حسابي | My account | M15.1 |
| `shell.appliesToAllBranches` | تنطبق على كل الفروع | Applies to all branches | M15.3 |
| `form.allSaved` | كل التغييرات محفوظة | All changes saved | M15.2 |
| `form.unsaved` | لديك تغييرات غير محفوظة | You have unsaved changes | M15.2 |
| `form.discard` | تجاهل | Discard | M15.2 |
| `form.leaveTitle` | تغييرات غير محفوظة | Unsaved changes | M15.2 |
| `form.leaveBody` | لديك تغييرات غير محفوظة. هل تريد المغادرة؟ | You have unsaved changes. Leave without saving? | M15.2 |
| `form.leave` | مغادرة | Leave | M15.2 |
| `form.stay` | البقاء | Stay | M15.2 |
| `form.counterLabel` (sr-only) | {{count}} من {{max}} حرفًا | {{count}} of {{max}} characters | M15.2 |
| `image.dropPrompt` | اسحب الصورة هنا أو اضغط للاختيار | Drag an image here or click to choose | M15.2 |
| `image.dropActive` | أفلت الصورة لرفعها | Drop the image to upload it | M15.2 |
| `image.logoHint` | JPEG أو PNG أو WebP، بحد أقصى 2 ميجابايت. PNG بخلفية شفافة يُطبع أفضل | JPEG, PNG or WebP, up to 2 MB, transparent PNG prints best | M15.3 |
| `image.saveNote` | تُحفظ الصورة عند الضغط على «حفظ» | The image is saved when you press Save | M15.4 |
| `image.logoSaveNote` | يُحفظ الشعار عند الضغط على «حفظ» | The logo is saved when you press Save | M15.3 |
| `settings.identityTitle` / `identityDesc` | هوية المنشأة / الاسم والشعار كما يظهران أعلى الإيصال | Business identity / Your name and logo, as shown at the top of the receipt | M15.3 |
| `settings.taxTitle` / `taxDesc` | التسجيل الضريبي / يُطبع الرقم الضريبي والسجل التجاري على كل فاتورة | Tax registration / Your VAT and CR numbers are printed on every invoice | M15.3 |
| `settings.receiptTitle` / `receiptDesc` | الإيصال / رسالة شكر أو معلومات تواصل لإيصالاتك | Receipt / A thank-you note or contact details for your receipts | M15.3 |
| `settings.rulesTitle` / `rulesDesc` | قواعد الكاشير / متى يحتاج الكاشير إلى موافقة المدير | Cashier rules / When a cashier needs a manager's approval | M15.3 |
| `settings.footerHint` | يُطبع أسفل الإيصال | Printed at the bottom of the receipt | M15.3 |
| `settings.discountThreshold` (changed) | حد موافقة المدير على الخصم | Discount needing manager approval | M15.3 |
| `settings.previewTitle` | معاينة | Preview | M15.3 |
| `settings.previewOpen` | معاينة الإيصال | Preview receipt | M15.3 |
| `settings.previewSheetTitle` | معاينة الإيصال | Receipt preview | M15.3 |
| `settings.previewNote` | طلب تجريبي وليس فاتورة حقيقية. تتحدّث المعاينة أثناء الكتابة. | A sample order, not a real invoice. It updates as you type. | M15.3 |
| `settings.sample.shawarma` | شاورما دجاج | Chicken shawarma | M15.3 |
| `settings.sample.cheese` | جبنة إضافية | Extra cheese | M15.3 |
| `settings.sample.coffee` | قهوة عربية | Arabic coffee | M15.3 |
| `settings.sample.kunafa` | كنافة | Kunafa | M15.3 |
Reused as is: `common.language`, `common.logout`, `common.save`, `common.saving`, `common.uploading`, `common.cancel`, `install.menu`, `roles.*`, `app.name`, `app.loading`, `image.hint`, `settings.title`, `settings.subtitle`, `settings.vatHint`, `settings.crHint`, `settings.discountHint`, `settings.saved`.
No longer used after M15 (delete in M15.4 once nothing references them): `settings.unsaved` (replaced by `form.unsaved`), `settings.business`, `common.userMenu`.

---

## G. File ownership and public APIs

### G.1 Waves
- **Wave 1, in parallel in one working tree:** M15.1 (shell) ∥ M15.2 (form kit). Their file sets below do **not** overlap.
- **Wave 2, in parallel:** M15.3 (Settings) ∥ M15.4 (roll-out). These are disjoint too.
- **API first.** Each wave-1 worker's **first step** is to create the files in G.3/G.4 with the final exported signatures (stub bodies are fine), so the other worker compiles against them. Then it fills in the bodies. M15.1 also adds **every key in §F** to both locale files in that first step.

### G.2 Ownership table
| File | M15.1 shell | M15.2 kit | M15.3 settings | M15.4 roll-out |
|---|---|---|---|---|
| `components/layout/AdminLayout.tsx` (slot, NAV groups, header, lifted sidebar state, mounts `UnsavedGuardHost`) | **owns** | – | – | – |
| `components/layout/AppShell.tsx` (`headerStart`) | **owns** | – | – | – |
| `components/layout/Sidebar.tsx` | **owns** | – | – | – |
| `components/layout/BottomTabBar.tsx` (grouped More) | **owns** | – | – | – |
| `components/layout/BranchSwitcher.tsx` | **owns** (style) | – | – | edits after M15.1 (`requestLeave`) |
| `components/layout/{HeaderBrand,UserMenu,FormLayout}.tsx`, `header-control.ts`, `form-layout.ts`, `action-bar-slot.ts` (new) | **owns** | – | – | – |
| `components/ui/StickyActionBar.tsx` | **owns** | – | – | – |
| `components/ui/PageHeader.tsx` (`scopeNote`) | **owns** | – | – | – |
| `components/ui/Skeleton.tsx` (`FormSkeleton`) | **owns** | – | – | – |
| `components/ui/icons.tsx` (all of §E) | **owns** | – | – | – |
| `components/install/InstallMenuItem.tsx` (`menu` variant) | **owns** | – | – | – |
| `features/admin/shared.tsx` | **owns** `LoadSkeleton`/`LoadState` only | – | – | edits after M15.1 (`NameFields`, `NameSortDialog`) |
| `i18n/locales/ar.json`, `en.json` | **owns**: adds all §F keys in step 1 | must not edit; reports any missing key to the master | owns in wave 2 (extra keys only, if any) | must not edit; reports missing keys |
| `styles/index.css` (`--color-line-strong`) | – | **owns** | – | – |
| `components/ui/Button.tsx` | – | **owns** | – | – |
| `components/ui/{FormField,Input,Select,Field,MoneyInput,ImageUpload,Dialog,ConfirmDialog}.tsx` | – | **owns** | – | – |
| `components/form/{unsaved-guard.tsx,useForm.ts,SaveBar.tsx}` (new) | – | **owns** | – | – |
| `lib/digits.ts` (new) | – | **owns** | – | – |
| `components/ui/SectionCard.tsx` (new) | – | – | **owns** | – |
| `features/admin/SettingsPage.tsx`, `features/admin/settings/{SettingsPreview.tsx,sample-receipt.ts}` (new) | – | – | **owns** | – |
| `features/admin/{ItemForm,CategoriesPanel,ModifiersPage,FloorPage,StaffPage,BranchForm,BranchesPage,StationsPage}.tsx` | – | – | – | **owns** |
| `features/expenses/ExpenseForm.tsx`, `features/opening-balances/{OpeningBalanceForm,OpeningBalancesPage}.tsx` | – | – | – | **owns** |
| `features/pos/receipt/Receipt80mm.tsx` | read only | read only | **import only, unchanged** | – |
| tests (`test/**`, `e2e/**`) | – | – | – | – (M15.5 `qa-tester`) |

M15.1 and M15.2 never edit each other's files. Where one needs the other's work (`AdminLayout` mounts `UnsavedGuardHost`; `SaveBar` wraps `StickyActionBar`), it imports the public API below.

### G.3 Public API from M15.1 (shell)
```ts
// components/layout/form-layout.ts
export type FormLayoutKind = 'form' | 'form-with-aside' | 'full';
export const FORM_COLUMN: string;        // 'w-full min-w-0 max-w-3xl'
export const ASIDE_GRID: string;         // 'xl:grid-cols-[minmax(0,48rem)_20rem]'

// components/layout/FormLayout.tsx
export function FormLayout(props: {
  kind?: FormLayoutKind;                 // default 'form'
  aside?: ReactNode;                     // only for 'form-with-aside'; shown at ≥ 1280
  children: ReactNode;
}): JSX.Element;

// components/ui/StickyActionBar.tsx
export function StickyActionBar(props: {
  children: ReactNode;                   // the row content
  layout?: FormLayoutKind;               // default 'form'; must match the page's FormLayout kind
  className?: string;
  'data-testid'?: string;
}): JSX.Element;                         // portals into AdminLayout's slot; inline when there is no slot

// components/ui/PageHeader.tsx (added prop)
PageHeader({ …existing, scopeNote?: string })

// components/ui/Skeleton.tsx
export function Skeleton(props: { className?: string }): JSX.Element;   // unchanged
export function FormSkeleton(props: { cards?: number }): JSX.Element;

// features/admin/shared.tsx
LoadState({ isPending, error, onRetry, skeleton?: 'kpis' | 'rows' | 'cards' | 'form' })  // default: phone ? 'cards' : 'rows'

// components/ui/icons.tsx
IconName gains: 'openingBalances' | 'language' | 'logout' | 'chevronDown' | 'idCard' | 'taxDoc' | 'receipt' | 'shieldCheck'
```

### G.4 Public API from M15.2 (form kit)
```ts
// lib/digits.ts
export type DigitKind = 'id' | 'integer' | 'decimal' | 'phone';
export function toLatinDigits(s: string): string;
export function normalizeDigits(raw: string, kind: DigitKind, maxDigits?: number): string;

// components/ui/Button.tsx (added prop)
Button({ …existing, busy?: boolean })    // busy ⇒ disabled + aria-busy + spinner, keeps variant colours

// components/ui/Input.tsx (added props)
Input({ …existing, normalize?: DigitKind; maxDigits?: number; suffix?: ReactNode; width?: 'full' | 'xs' })
Textarea({ …existing })                  // counter appears automatically when maxLength is set; `rows` honoured

// components/ui/ImageUpload.tsx (added props)
ImageUpload({ …existing, hint?: string; note?: string })

// components/ui/Dialog.tsx (added props)
Dialog({ …existing, guard?: UnsavedGuard; 'data-testid'?: string })

// components/form/unsaved-guard.tsx
export interface UnsavedGuard {
  dirty: boolean;
  bypass(): void;                        // let the next navigation through (call after a save, before navigate/close)
  confirmLeave(): Promise<boolean>;      // true at once when clean; else shows the dialog
}
export function useUnsavedGuard(dirty: boolean): UnsavedGuard;
export function UnsavedGuardHost(): JSX.Element | null;   // mounted once in AdminLayout
export function requestLeave(): Promise<boolean>;          // for non-navigation switches (branch scope)

// components/form/useForm.ts
export type FieldErrors<V> = Partial<Record<Extract<keyof V, string>, string>>;
export interface FormApi<V> {
  values: V;
  set<K extends keyof V>(field: K, value: V[K]): void;     // CHANGE event (clears that field's server error)
  dirty: boolean;                                          // values ≠ baseline (per-key ===; arrays/objects by JSON)
  error(field: Extract<keyof V, string>): string | null;   // visible error (B11)
  onBlur(field: Extract<keyof V, string>): () => void;     // BLUR handler factory
  submit(): boolean;                                       // SUBMIT: arm + focus first invalid; true when valid
  setServerErrors(errors: Record<string, string>): void;
  reset(): void;                                           // Discard: back to baseline
  commit(saved?: V): void;                                 // after save: new baseline (default: current values)
  formRef: RefObject<HTMLFormElement | null>;
}
export function useForm<V extends Record<string, unknown>>(opts: {
  initial: V;
  validate: (values: V) => FieldErrors<V>;                 // pure, every render
}): FormApi<V>;
export interface FieldErrorsApi {                         // for forms that keep their own state (OpeningBalanceForm rows)
  error(field: string): string | null;
  change(field: string): void;                             // call from your own setter (CHANGE event)
  onBlur(field: string): () => void;
  submit(): boolean;
  setServerErrors(errors: Record<string, string>): void;
  reset(): void;                                           // RESET / COMMIT
  formRef: RefObject<HTMLFormElement | null>;
}
export function useFieldErrors(liveErrors: Record<string, string>): FieldErrorsApi;

// components/form/SaveBar.tsx
export function SaveBar(props: {
  formId: string;
  dirty: boolean;
  saving: boolean;
  onDiscard: () => void;
  error?: ReactNode;                     // <SaveError …/> from features/admin/shared
  saveLabel?: string;                    // default t('common.save')
  secondary?: ReactNode;                 // replaces Discard (Opening balances Cancel)
  layout?: FormLayoutKind;               // passed to StickyActionBar; default 'form'
  'data-testid'?: string;                // default 'save-bar'
}): JSX.Element;
```
Typical page form (what M15.3/M15.4 write):
```tsx
const form = useForm({ initial, validate });
const guard = useUnsavedGuard(form.dirty);
const onSubmit = async (e: FormEvent) => {
  e.preventDefault();
  if (!form.dirty || !form.submit()) return;
  try { await save.mutateAsync(toPayload(form.values)); form.commit(); toast.success({ key: 'settings.saved' }); }
  catch (err) { form.setServerErrors(serverFieldErrors(t, err)); }
};
<form id="settings-form" ref={form.formRef} onSubmit={onSubmit} noValidate>…
  <Input id="s-vat" value={form.values.vatNumber} onChange={(e) => form.set('vatNumber', e.target.value)}
         onBlur={form.onBlur('vatNumber')} error={form.error('vatNumber')} normalize="id" maxDigits={15} dir="ltr" inputMode="numeric" />
</form>
<SaveBar formId="settings-form" dirty={form.dirty} saving={save.isPending} onDiscard={form.reset}
         error={<SaveError error={save.error} onRetry={…} onReload={…} />} layout="form-with-aside" />
```
Sheet form: `const guard = useUnsavedGuard(form.dirty)`; `<Dialog guard={guard} …>`; on success `guard.bypass(); onClose();`.

---

## H. Notes and decisions

**Applies app-wide (shared components).** B10 (disabled/busy buttons) and B13 (input borders) change `Button` and `controlClass`, which POS, KDS, auth and the platform console share. No POS/KDS/platform file is edited; their buttons and inputs just pick up the new look (same thing, same look). Busy buttons keep their colour, so the POS Pay/Confirm flows look the same while working.

**Decisions taken here within the approved scope** (the master may confirm them with the user):
1. Sheet forms ask before closing **only** through backdrop, Escape or ×; their Cancel button discards without asking (B8 rule 6).
2. The branch switcher asks too when a form is dirty (`requestLeave`, wired in M15.4), because Opening balances remounts on a scope change.
3. On phones, the language toggle moves from the header into the user menu (2 taps instead of 1), and the More sheet lists only pages.
4. The "applies to all branches" note shows only with 2 or more active branches.

**Noticed, not in scope** (no change in M15): the `Switch` off-track (`bg-line` on white, 1.3:1) is below 3:1 too. A later polish could use `bg-line-strong` for the off track.

**Verification checklist for the user (visual sign-off)**: at 1024, 1280, 1440 and 1620 in AR and EN, Save's end edge lines up with the Settings card's end edge and the bar spans edge to edge. One logo in the header, aligned with the sidebar, in both sidebar states. Avatar menu at 360. Grouped sidebar with labels / dividers. Clean bar reads «كل التغييرات محفوظة» with a grey Save. Paste "300 000 000 000 003" into VAT. Drop a logo on the dashed zone. Type a footer and watch the preview (≥ 1280) or open it from the button (< 1280). Click a menu item with unsaved edits and get the Leave/Stay dialog.
