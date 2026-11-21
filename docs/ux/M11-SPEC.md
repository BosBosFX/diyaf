# M11 polish spec (ux-designer, M11.0a)

Date: 2026-11-22 · Build checked: working tree at `2ff4370` (M10), served by a throwaway Vite on :5188 against the dev DB.
Companions: [`DESIGN-SPEC.md`](DESIGN-SPEC.md) (tokens, components), [`AUDIT.md`](AUDIT.md) (finding IDs, §9 has the M11 status table).
**This spec wins over DESIGN-SPEC §2.1 (KPI tile bullet) and ARCHITECTURE §15.8.3 (`BottomTabBar` sizes) where they disagree.** The architect should fold §1 and §2 into those sections.

Screenshots (for understanding only, temporary):
`/tmp/claude-1000/-home-besafx-Desktop-diyaf/f040890e-2aa4-4f0c-9a78-ec59a5172774/scratchpad/m11/shots/`
- before: `{ar,en}-{390,360}-admin.png`, `…-tabbar-dashboard.png`, `…-tabbar-reports.png`, `…-expenses.png`, `…-more.png`
- DOM mock of §1 + §2 (no code changed): `mock-ar-360.png`, `mock-en-360-tabbar.png`

Contents: §1 KPI cards · §2 bottom tab bar · §3 install banner (look only) · §4 new small findings (N1–N7) · §5 the 25 P3 items · §6 implementation groups · §7 copy table · §8 user decisions.

---

## 1. Dashboard KPI cards on phones (user priority 1)

### What is wrong (measured)
`DashboardPage.tsx` L124 + `Kpi`: money KPIs are `col-span-2` below `sm`, count KPIs are half width. At 360 the cards are 328 / 156 / 328 / 156 px wide, with heights 118 / 122 / 94 / 98. Nothing lines up, and the eye zig-zags (`ar-360-admin.png`).
The labels are `text-base`, so «صافي مبيعات اليوم» (127 px) wraps inside a 126 px half card.

### Decision: one 2-column equal grid at every phone width, one value size for all four tiles
Every tile has the same width and the same value size. Values sit on the same baseline across a row, and the hints sit on the card bottoms.

```tsx
// DashboardPage.tsx L124
<div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">   // grid-cols-2 = repeat(2, minmax(0, 1fr))
```
Make it a shared component, `components/ui/KpiTile.tsx` (it replaces the local `Kpi`; the Expenses summary uses it too, see N7):
```tsx
export function KpiTile(props: { label: string; hint?: ReactNode; children: ReactNode; 'data-testid'?: string }): JSX.Element;
// root   : flex min-w-0 flex-col rounded-3xl border border-line bg-white p-4 sm:p-5
// label  : line-clamp-2 text-sm leading-snug text-ink-soft sm:text-base
// value  : mt-1 whitespace-nowrap font-bold leading-snug text-primary tabular-nums
//          text-xl sm:text-3xl lg:text-2xl xl:text-3xl
//          + below sm only: text-lg instead of text-xl when useMoneyDisplay() === 'text' (font-failure fallback)
// hint   : mt-auto pt-1 text-sm leading-snug text-ink-soft
```
- Drop the `money` prop and the `col-span-2 sm:col-span-1` rule. The count tiles (orders, open shifts) use the same value size as the money tiles.
- `mt-auto` on the hint pins it to the card bottom, so two cards in a row (stretched to equal height by the grid) keep their hints aligned even when one hint wraps.

### Fit check (Tajawal bold, measured in the browser; inner width = card − 2 × padding)

| Width | Columns × card | Inner | Value size | Riyal sign `⃁ 123,456.78` | Sign `⃁ 9,999,999.99` | Text fallback AR `123,456.78 ر.س` |
|---|---|---|---|---|---|---|
| 360 | 2 × 158 | 126 | xl (20 px) | 106 ✓ | 124 ✓ (just fits) | lg: 120 ✓ |
| 390 | 2 × 173 | 141 | xl | 106 ✓ | 124 ✓ | lg: 120 ✓ |
| 640–767 | 2 × 296 | 256 | 3xl | 160 ✓ | 192 ✓ | 201 ✓ |
| 768–1023 (rail 80) | 2 × 312 | 272 | 3xl | ✓ | ✓ | ✓ |
| 1024–1279 (rail 80) | 4 × 212 | 172 | 2xl (24 px) | 127 ✓ | 146 ✓ | 161 ✓ |
| ≥ 1280 (sidebar 256) | 4 × 232 | 192 | 3xl | 160 ✓ | 192 ✓ (just fits) | 201 ✗ (fallback only; accepted) |

Labels at 360 with `text-sm`: «صافي مبيعات اليوم» 111 px, «الورديات المفتوحة» 98, "Today's net sales" 96. All fit on one line, and `line-clamp-2` is only a guard.
Hint: «أمس: ⃁ 123,456.78» is 110 px (one line). "Yesterday: ⃁ 123,456.78" is 136 px, so it wraps after "Yesterday:". The amount never splits, and `mt-auto` keeps the row tidy.
DOM mock at 360 (AR) with 123,456.78 and 9,999,999.99: `mock-ar-360.png`. Both fit, and the four cards are equal width and aligned.

**DESIGN-SPEC §2.1, KPI bullet, replaced by:** "KPI and summary tiles use `KpiTile` in `grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4` at every width (two equal columns on phones). The value is `text-xl` below `sm` (`text-lg` in text-currency mode), `sm:text-3xl lg:text-2xl xl:text-3xl`."

---

## 2. Phone bottom tab bar (user priority 2)

### What is wrong (measured at 360 and 390, AR and EN)
| Measure | Now | Problem |
|---|---|---|
| Bar height | 57 px (56 + 1 border) | too short for a 28 px icon plus breathing room |
| Pill top → bar top | **2 px** | the active pill touches the top border (the user's complaint) |
| Label bottom → bar bottom | 1 px | the label hugs the bottom edge whenever the safe area inset is 0 (Android) |
| Icon | 24 px in a 56 × 32 pill | reads small next to 14 px labels |
| Tab widths | AR 76/64/76/86/64, EN 75/64/64/64/64 | `flex-1` without `min-w-0`/`basis-0`, so the long labels push the tabs wider |
| Overflow at 360 | AR **398 px of tabs in a 360 px bar**, EN 363 px | the **More tab is cut off** in Arabic («المزي», `ar-360-tabbar-dashboard.png`). Treat this as P1. |
| `more` icon | three `h.01` dots, about 2 px each | almost invisible |

### Spec (Material 3 navigation bar proportions, with a 28 px icon)
```
nav[data-testid=app-tabbar]
  flex border-t border-line bg-white shadow-bar
  padding-inline: max(0.25rem, env(safe-area-inset-left), env(safe-area-inset-right))   ← new utility `px-safe-tight`
  padding-bottom: max(0px, calc(env(safe-area-inset-bottom) - 0.5rem))                   ← new utility `pb-safe-tab`
tab (NavLink / More button)
  group flex min-w-0 flex-1 basis-0 flex-col items-center justify-start gap-1 px-0 pt-3 pb-2
  select-none [-webkit-touch-callout:none] + FOCUS (focus-visible:ring-2 ring-primary/40, ring-inset)
  pill   : grid h-9 w-16 place-items-center rounded-full (36 × 64)
           active  bg-primary-soft text-primary
           idle    text-ink-soft group-active:bg-line/60
           motion-safe:transition-colors duration-150
  icon   : size-7 (28 px), stroke unchanged (1.8 → about 2.1 px rendered)
  label  : max-w-full truncate text-sm font-medium leading-5 (14/20)
           active text-primary · idle text-ink-soft. No bold on active (width, see below).
```
Vertical rhythm (no safe area): 1 border + **12 top** + 36 pill + 4 gap + 20 label + 8 bottom = **81 px**. This is the M3 80 dp bar. The whole tab, including the 12 px above the pill, is the touch target (70 × 80 at 360).
With the iPhone home indicator (inset 34): the bar is 81 + 26 = 107 px, and the label sits 34 px above the screen edge, as in native iOS tab bars.

**`AppShell.tsx`**: `TABBAR = '3.5rem'` becomes `5rem`, and
`--shell-bottom: calc(5rem + 1px + max(0px, env(safe-area-inset-bottom) - 0.5rem))`, so the Toaster sits above the taller bar. `--content-safe-bottom` is unchanged.
**`styles/index.css`**: two `@utility` blocks next to `px-safe`, `px-safe-tight` and `pb-safe-tab` (values above). Both are symmetric and direction-neutral, like `px-safe`.

**Width math at 360 (the minimum).** The bar inner is 352 px, so each of 5 tabs is 70.4 px. Label widths at `text-sm font-medium`: «لوحة التحكم» 68, «المصروفات» 68, «التقارير» 40, «المزيد» 34, "Dashboard" 67, "Expenses" 55. All fit. Bold would push «المصروفات» to 73, so active labels stay `font-medium`: colour plus the pill mark the active tab.
«قائمة الطعام» (78) does not fit, so the tab bar uses a **short label**: new key `nav.tabMenu` = «القائمة» / "Menu" (40 / 33). The More sheet, the sidebar and the phone header keep «قائمة الطعام». `AdminLayout` `NAV` gets an optional `tabKey` (`menu` → `tabMenu`), and `tabs` map `label: t(n.tabKey ?? 'nav.' + n.key)`.
DOM mock (equal 70 px tabs, nothing truncated, 81 px bar): `mock-en-360-tabbar.png`, `mock-ar-360.png`.

**Icons** (`components/ui/icons.tsx`):
- `more`: visible dots: `['M5 12m-1.4 0a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0', 'M12 12m-1.4 0a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0', 'M19 12m-1.4 0a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0']` (stroked small circles, about 5 px dots at 28 px).
- `menu` is a hamburger, which on a phone reads as "open the menu drawer". Use a fork and knife: `['M7 3v18', 'M4 3v5a3 3 0 0 0 6 0V3', 'M17 21V3c-2.2 1.2-3 4-3 7v3h3']`.
- `modifiers` and `settings` are both slider icons and look the same in the More sheet. Keep `settings`; `modifiers` becomes a plus in a rounded square: `['M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z', 'M12 8.5v7', 'M8.5 12h7']`.
- New for §3: `share` `['M12 15V3', 'M8 7l4-4 4 4', 'M8 11H6v10h12V11h-2']` and `addSquare` (the same path as the new `modifiers`; give it its own name).

The POS `BottomTabBar` use in `PosLayout` is dormant since M9 (§17.4) and needs no change.

---

## 3. Install-prompt banner: visuals only (user priority 4)
The architect owns behaviour: when it shows, platform detection, `beforeinstallprompt`, dismissal persistence, key names. This section only fixes the look. If the contract names keys differently, the contract wins; the copy below stays.

### 3.1 Component: `components/ui/InstallBanner.tsx` (A)
```tsx
export function InstallBanner(props: {
  placement: 'inline' | 'corner';   // inline: back-office content; corner: /pin on ≥ lg
  onInstall(): void;                // Chromium: native prompt · iOS: opens the how-to sheet (§3.4)
  onDismiss(): void;
}): JSX.Element;
```
```
root     role="region" aria-labelledby=<titleId>
         flex items-center gap-3 rounded-2xl border border-primary/20 bg-primary-soft p-2 ps-3
symbol   <img src="/brand/diyaf-symbol.svg" alt="" class="size-10 shrink-0 rounded-xl">   (40 px)
text     min-w-0 flex-1
  title  id=<titleId> text-base font-bold leading-snug text-primary-dark   (wraps to 2 lines at 360: allowed)
  body   hidden sm:block text-sm leading-snug text-ink-soft
action   <Button size="md" class="shrink-0 px-4">   primary, min-h-12
close    <button class="grid size-12 shrink-0 place-items-center rounded-2xl text-ink-soft active:bg-white/60 + focus ring"
                 aria-label=«إخفاء» / "Dismiss"> <Icon name="close"/>
```
- Height: 56 px (one-line title) or 64 px (two-line title at 360). At 360, the title column is about 120 px, so «ثبّت ضياف للوصول السريع» (191 px) sets on 2 lines; "Install Diyaf for quick access" sets as "Install Diyaf for / quick access".
- Contrast: primary-dark on primary-soft 8.4:1, ink-soft on primary-soft 4.8:1, white on primary 6.9:1.
- The button label is the same on iOS and Chromium: «تثبيت» / "Install". On iOS it opens §3.4, whose title explains the manual steps.
- No entry animation is needed. On dismiss, an optional `motion-safe` 150 ms fade-out; layout below moves up immediately afterwards.

### 3.2 Back office (phones, tablets, desktop): `placement="inline"`
- Position: **first child of the content container** in `AdminLayout` (inside `page-pad`, inside the shared `max-w-6xl` container from P3-08), `mb-4`, above each page's `PageHeader`. It scrolls with the page.
- It does **not** go into `AppShell`'s fixed `banner` slot: on a 740 px phone a fixed strip would cost 56–64 px on every screen until dismissed.
- Relative to the chrome: app header above (unchanged); no offline strip exists in the back office (the POS strip lives in `PosLayout` only); the bottom tab bar is untouched; toasts stay at the bottom above the tab bar. If a back-office offline strip is ever added, it sits in the `banner` slot above the scroll region, so the install banner stays under it automatically.
- `/help/**` uses its own shell: no banner there.

### 3.3 POS PIN screen on tablets: `placement="corner"` (and inline below `lg`)
The 1280 × 720 budget on `/pin` has about 85 px to spare (M6.4 sign-off P1-03). In a browser tab, before the app is installed, the viewport is even shorter. So at `lg` and above **the banner takes no layout height**:
```
≥ lg (1024+)  : absolute start-4 top-[max(1rem,env(safe-area-inset-top))] z-10 w-[min(25rem,calc(50%-6rem))] shadow-sm
                → the top-start corner (top-right in Arabic). LangToggle + Help keep the top-end corner.
768–1023 (md) : in flow, the first child of the AuthShell column, mb-4 w-full max-w-3xl (portrait tablets have height to spare)
< 768         : never rendered (the device gate owns these widths)
```
- Geometry at 1280 × 720: the banner occupies y 16–72 and x 16–416 from the start edge. The centred logo row is at x 560–720 and y ≈ 42–90, and the card starts at y ≈ 102. **No overlap, and 0 px of the budget is used.** At 1024: the banner is 16–416 and the logo 432–592, so there is still no overlap.
- When the staff grid is taller than the viewport and scrolls, the card can pass under the floating banner. This is acceptable: the banner has a solid fill and `shadow-sm`, the same as the existing `LangToggle` corner.
- Ownership: A adds an optional `topStart?: ReactNode` slot to `AuthShell` (rendered with the classes above); B passes `<InstallBanner placement="corner" …/>` from `PinLogin.tsx` only (not from `/login` or `/device-setup`).

### 3.4 iOS how-to sheet (A, inside `InstallBanner.tsx`)
`Dialog` (`center`; it is automatically a bottom sheet below 768), title «تثبيت ضياف» / "Install Diyaf".
```
intro  text-base leading-relaxed text-ink   «أضِف ضياف إلى الشاشة الرئيسية ليفتح بملء الشاشة مثل أي تطبيق.»
                                            "Add Diyaf to your Home Screen so it opens full screen, like any app."
ol     mt-4 flex flex-col divide-y divide-line
  li   flex items-start gap-3 py-3
       step no. : grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft font-bold text-primary-dark tabular-nums (1, 2, 3; Latin digits)
       text     : text-base leading-relaxed
       inline UI chip (icon inside a sentence): inline-grid size-8 place-items-center rounded-lg border border-line bg-white align-middle mx-1, Icon size-5 text-primary
footer one primary button «فهمت» / "Got it" (closes the sheet; it does not dismiss the banner)
```
| # | AR | EN |
|---|---|---|
| 1 | اضغط زر المشاركة [share] في Safari. <br>`text-sm text-ink-soft`: في الأسفل على iPhone، وفي الأعلى على iPad. إن لم تجده فاضغط ⋯ ثم «مشاركة». | Tap the Share button [share] in Safari. <br>At the bottom on iPhone, at the top on iPad. Can't see it? Tap ⋯, then "Share". |
| 2 | مرّر واختر «إضافة إلى الشاشة الرئيسية» [addSquare]. | Scroll and choose "Add to Home Screen" [addSquare]. |
| 3 | اضغط «إضافة». | Tap "Add". |

The labels in «» / "" are Apple's own Safari strings (AR / EN), so the user sees the same words on screen.

---

## 4. New small findings from this pass (N1–N7)

| ID | Rank | Screen | Problem → fix | Files | Group |
|---|---|---|---|---|---|
| N1 | P1 | tab bar at 360 AR | The More tab is cut off (398 px of tabs in 360 px). Fixed by §2 (`min-w-0 basis-0`, tight side padding, `nav.tabMenu`). | `BottomTabBar.tsx`, `AdminLayout.tsx`, `index.css` | A |
| N2 | P2 | `/admin` 360, `mock-ar-360.png` (trend) | The 7 per-bar amount labels collide on phones («0.003,608.14,329.73…»). **Below `sm`, render the trend as 7 horizontal rows**: `grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 min-h-10`: weekday `text-sm text-ink`; bar track `h-3 rounded-full bg-ivory` with fill `h-3 rounded-full bg-sand` (today `bg-primary`) at `width: max(pct,2)%` (it grows toward the inline-end, mirrored automatically); amount `<Amount currency={false}>` `text-sm tabular-nums text-ink-soft`, today `font-bold text-primary`. From `sm` up, keep the current vertical chart. Same `data-testid="trend"`, branch on `useBreakpoint()==='phone'`. | `DashboardPage.tsx` `Trend` | A |
| N3 | P3 | dashboard trend heading | «(صافي المبيعات بـ ⃁ )»: a stray space before «)» and an awkward «بـ». Render `{t('dashboard.trendUnit')} · <CurrencySign/>` with no parentheses; copy «صافي المبيعات» / "Net sales". | `DashboardPage.tsx`, locales | A |
| N4 | P3 | More sheet (`ar-390-more.png`) | Modifiers and Settings use near-identical slider icons; the `more` dots are invisible; Menu is a hamburger. Icon fixes in §2. | `icons.tsx` | A |
| N5 | P3 | POS cart lines | Line notes are `italic` (CartPanel L310); DESIGN-SPEC §4 bans italics on Arabic. Remove `italic`; keep the quotes and `text-ink-soft`. | `CartPanel.tsx` | B |
| N6 | P3 | M6.4 deferred minor | A toast can cover a dialog's footer (cash movement + approval). When any `[role=dialog][aria-modal=true]` is open, the Toaster renders **top-centre** (`top-[max(1rem,env(safe-area-inset-top))]`) instead of the bottom. | `Toaster.tsx` | A |
| N7 | P3 | `/admin/expenses` (`en-360-expenses.png`) | The summary tiles are 4 full rows (`grid-cols-1`), unlike the Dashboard after §1. Use `KpiTile` in the same `grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4`. Count, net, VAT and total all fit at 360 per the §1 table. | `ExpensesPage.tsx` L146–167 | A |

---

## 5. The 25 open P3 items (P3-21 done in M10, excluded)

**Status: 2 done · 0 obsolete · 23 open** (10 of the open ones are partly done; the remaining work is below).
Nothing is obsolete: no P3 was phone-only POS/KDS, and every POS/KDS item still applies on tablets.

| ID | Status (code checked 2026-11-22) | Group |
|---|---|---|
| P3-01 dialog footer corners | **Done** (`Dialog.tsx` footer `bg-white`, `md:rounded-b-3xl` / side sheet `md:rounded-bs-3xl`) | – |
| P3-02 Cancel always `outline` | Open: mixed `secondary` / `ghost` / `outline` | A + B |
| P3-03 focus ring | **Done** (Button, Tabs, chips, LangToggle, nav links) | – |
| P3-04 LangToggle on dark headers | Partly: POS done; **KDS** still uses the default white pill | B |
| P3-05 skeleton loading | Partly: `Skeleton.tsx` exists but nothing uses it | A |
| P3-06 compact empty states | Partly: KDS done; Sales "no match" and Shift "no movements" are still plain text | B |
| P3-07 LTR inputs align right in AR | Partly: `Input` done (`rtl:text-end`); `MoneyInput` is not | A |
| P3-08 one admin container | Open: page roots use 3xl/4xl/5xl/6xl/7xl | A |
| P3-09 header Logout + sidebar icons | Partly: icons done; Logout is still `secondary` (sand), in the header and the More sheet | A |
| P3-10 sort default, swatch ring | Partly: the swatch has a selected state (`border-ink`); the sort default is still `length` | A |
| P3-11 expenses: clear filters, date sort | Open: no Clear filters button (web, A); the API orders by `id` (outside web) | A + API |
| P3-12 reports way back | Open | A |
| P3-13 KDS header | Partly: the sound toggle now shows its state (done); the live dot is still Sand and the KDS still says «تسجيل الخروج» | B |
| P3-14 Ready ticket clear hint | Open (`clearAt` is already in the ticket schema) | B |
| P3-15 KDS ticket density | Open | B |
| P3-16 Close shift tile | Open (solid `bg-danger`) | B |
| P3-17 billed order → Pay primary | Open | B |
| P3-18 tables legend and occupied time | Partly: the grid fills the width (done); the legend and occupied time are not done | B |
| P3-19 empty cart | Open | B |
| P3-20 receipt / Z button hierarchy | Open (two primaries on both screens) | B |
| P3-22 unregistered device hint | Open | B |
| P3-23 device setup hint and code chip | Open | B |
| P3-24 no `text-xs` in UI | Partly: dashboard done; `SyncPill.tsx` L147 is left | B |
| P3-25 category rail wrapping | Partly: `lg:whitespace-normal` done; `leading-tight` and the unbalanced breaks remain | B |
| P3-26 sent chip per cart line | Open | B |

### 5.1 Group A specs (back office and shared UI)

**P3-02 (A part): Cancel = `outline`.** Change `variant="secondary"` → `"outline"` on the Cancel buttons in `features/admin/shared.tsx` L274, `ModifiersPage.tsx` L296 and L383, `CategoriesPanel.tsx` L211, `FloorPage.tsx` L242, `ItemForm.tsx` L146, `StaffPage.tsx` L318, `expenses/ExpenseForm.tsx` L140. Retry buttons are `outline` too (DESIGN-SPEC §5.12): `admin/shared.tsx` L87, L91, L202 and `reports/ReportPage.tsx` L191.

**P3-05: skeletons.** `LoadState` (`admin/shared.tsx` L181) gets `skeleton?: 'kpis' | 'rows' | 'cards'` (default `'rows'`). When pending, render `<div role="status" aria-label={t('app.loading')}>` plus:
- `kpis`: the §1 grid with 4 × `<Skeleton className="h-28 rounded-3xl"/>`;
- `rows`: `rounded-3xl border border-line bg-white p-4` holding 6 × `<Skeleton className="h-10"/>` with `gap-3`;
- `cards`: 6 × `<Skeleton className="h-20 rounded-3xl"/>`.

Callers: Dashboard `kpis`, Expenses `rows` (`cards` on phone), menu, staff, devices, floor and modifiers `rows`/`cards` by breakpoint. `ReportPage.tsx` L213 and L244 use `rows`. Keep the text "جارٍ التحميل…" only on the load-more buttons. POS screens are untouched (Dexie loads are under 300 ms).

**P3-07 (rest).** `MoneyInput.tsx`: the input's `text-start` becomes `text-start rtl:text-end`, so in Arabic the number sits next to the currency suffix, under the right-aligned label.

**P3-08: one container.** In `AdminLayout.tsx`, the content becomes `<div className="page-pad"><div className="mx-auto w-full min-w-0 max-w-6xl">{installBanner}<Outlet/></div></div>`. Remove the `mx-auto max-w-*` roots from `FloorPage`, `StaffPage`, `DevicesPage`, `StationsPage`, `ModifiersPage`, `ReportsListPage`, `ReportPage` (7xl), `ExpensesPage` and `DashboardPage`. Forms keep their own `mx-auto max-w-3xl` (`SettingsPage` L127, L219). Result: every page title starts at the same x.

**P3-09 (rest).** Logout → `variant="outline"` in the header (`AdminLayout.tsx` L83) and in the More sheet (L116, keep `size="lg"`, add `w-full`).

**P3-10 (rest).** `nextSort` = `max(existing sortOrder) + 10` (0 when the list is empty) in `CategoriesPanel.tsx` L139, `StationsPage.tsx` L84, `ModifiersPage.tsx` L75 and `FloorPage.tsx` L149. Use a helper `nextSortOrder(rows)` in `admin/shared.tsx`.

**P3-11 (web part).** In `ExpensesPage.tsx` L173, when `filtered`, `action` = `<Button variant="outline" onClick={clearFilters}>{t('common.clearFilters')}</Button>` (the key exists: «مسح عوامل التصفية» / "Clear filters"). It resets category, paid-from and the range to the default preset.

**P3-12: a way back from a report.** Above the `PageHeader` in `ReportScreen` (`ReportPage.tsx` L55), add a back link:
```tsx
<Link to="/admin/reports" className="-ms-2 mb-1 inline-flex min-h-12 items-center gap-1 rounded-2xl px-2 text-base font-medium text-primary active:bg-primary-soft + focus ring">
  <Icon name="back" className="size-5"/>{t('reports.title')}      // «التقارير» / "Reports"; the icon mirrors in RTL
</Link>
```
Drop the "24 px icons on report cards" sub-item: it is low value and would need 8 new icons.

**N1–N4, N6, N7 and §1–§3** as specified above.

### 5.2 Group B specs (POS, KDS, shifts, auth)

**P3-02 (B part): Cancel = `outline`.** `pos/CancelDialog.tsx` L31 (`secondary`), `pos/SyncPill.tsx` L121 (`secondary`), `shifts/CashDialog.tsx` L88 (`ghost`), `pos/sales/SalesPage.tsx` L144 (`ghost`), `auth/ResetDeviceCard.tsx` L137 (`secondary`). Retry in `auth/PinLogin.tsx` L111 → `outline`. KDS recall "استرجاع" (`KdsPage.tsx` L333) → `outline`.

**P3-04 (KDS).** In `KdsPage.tsx` L239 and L254, `<LangToggle className="text-ink" />` becomes `<LangToggle tone="onPrimary" />`.

**P3-06 (rest).**
- `SalesPage.tsx` L85–87: `<EmptyState size="compact" title={t('pos.sales.noMatch')} action={<Button variant="outline" onClick={() => setQuery('')}>{t('pos.sales.clearSearch')}</Button>} />`. New key: «مسح البحث» / "Clear search". Use the page's actual search-state setter.
- `ShiftPage.tsx` L102: `<EmptyState size="compact" title={t('shifts.noMovements')} />`.

**P3-13 (rest), KDS header.**
- Live dot `bg-live` (mint `#7FD3B5`) instead of `bg-sand`.
- Connecting/offline pill (`bg-sand text-ink`): dot `bg-ink`. Unauthorized (`bg-danger text-white`): dot `bg-white`.
- The logout control reads `t('pos.lock')` «قفل» / "Lock": the `aria-label` at L226 and the text at L260. Same `logout()` behaviour.

**P3-14: Ready ticket clear hint** (`TicketCard.tsx`, below the Served button). When `isReady`, show `<p className="mt-2 text-center text-sm text-ink-soft" data-testid="kds-clear-hint">`:
- if `clearAt` is set: «يُزال تلقائيًا خلال {{min}} د» / "Clears in {{min}} min", with `min = max(1, ceil((clearAt − now)/60000))`, refreshed on the existing elapsed-timer tick;
- otherwise (unpaid, waiting for payment): «يُزال عند الدفع» / "Clears when paid".

**P3-15: KDS density** (`TicketCard.tsx`).
- Card `p-4` → `p-3`.
- Bump button L176: `min-h-16 text-2xl` → `min-h-14 text-xl` (still above 48).
- Header: label, station chip and `where` on one wrapping row: move the `where` text into the `flex flex-wrap items-center gap-2` row as `<span className="text-base text-ink-soft">`. The split note stays on its own line.

**P3-16.** `ShiftPage.tsx` L80: the Close shift tile `bg-danger text-white` → `border border-danger/40 bg-white text-danger active:bg-danger-soft` (the `danger-outline` look; keep the tile `action` size). The blind-count flow remains the confirmation.

**P3-17.** `OrdersPage.tsx` L250–262 (the actions are a column at `md+` and a row below `md`):
- `o.status === 'billed'`: Pay = primary, rendered **first** in the DOM (top of the column), and Continue = `outline`.
- `open`: Continue primary first, and Pay `outline` (instead of `secondary`).
- Pay reads `t('pos.cart.pay')` with no amount (the amount is on the card).

**P3-18 (rest).** `TableGrid.tsx`:
- Legend L59–66: chips `inline-flex min-h-8 items-center gap-2 rounded-full border border-line bg-white px-3 text-sm text-ink`, swatch `size-3 rounded-full` in the state fill, and drop `aria-hidden` (the legend is real information).
- Occupied tiles: add a line under the amount: `منذ {{min}} د` / `{{min}} min`, from `occ.since`, `text-sm tabular-nums`, refreshed every 60 s. Show hours from 60 minutes on: `منذ 1 س 05 د` / `1 h 05 min`.

**P3-19.** `CartPanel.tsx` L281: the `<li>` becomes `<li className="grid h-full place-items-center"><EmptyState size="compact" title={t('pos.cart.emptyTitle')} body={t('pos.cart.empty')} /></li>`, centred in the line list. New key `pos.cart.emptyTitle`: «السلة فارغة» / "The cart is empty". The existing body: «اضغط على صنف لبدء الطلب».

**P3-20.**
- `pos/receipt/ReceiptPage.tsx` L68–76, in DOM order (inline-start → inline-end): Back `ghost` · Print copy `outline` (`reprint`, relabel the key to «طباعة نسخة» / "Print copy") · Print `outline` · New order **primary** `size="lg"`.
- `shifts/ShiftReportPage.tsx` L113–121 (Z): Print → `outline`; «فتح وردية جديدة» stays primary and moves to the inline-end, after `LangToggle`. X: Back `ghost`, Print primary (unchanged).

**P3-22.** `auth/AdminLogin.tsx`: when `next === '/device-setup'` and there is no device token, render `<Alert tone="info" className="mb-4">` above the form: «هذا الجهاز غير مسجّل كنقطة بيع. سجّل الدخول كمسؤول لتسجيله.» / "This browser isn't registered as a POS. Sign in as an admin to register it."

**P3-23.** `auth/RegisterDevice.tsx`:
- Under the name field, when it is empty, add a hint (`FormField hint`): «اكتب اسمًا للجهاز للمتابعة» / "Enter a device name to continue".
- The done card (L56–66): title `text-xl font-bold` «تم تسجيل الجهاز» / "Device registered". Then the code chip `<bdi dir="ltr" className="my-3 inline-block rounded-2xl bg-primary-soft px-5 py-2 text-[2rem] font-bold leading-snug text-primary-dark tabular-nums">P01</bdi>` and the body `text-base text-ink-soft` «سيظهر هذا الرمز في أرقام الفواتير» / "This code appears in invoice numbers". Then the existing Continue button.

**P3-24 (rest).** `SyncPill.tsx` L147: `text-xs text-ink-soft/70` → `text-sm text-ink-soft`.

**P3-25 (rest).** In `ItemGrid.tsx` L24 (rail chip), `leading-tight` → `leading-snug [text-wrap:balance]`, and add `lg:line-clamp-2`. In L89 (tile name), `leading-tight` → `leading-snug`. Keep `lg:min-h-16`. Check «المطبق والسندويتشات» breaks as «المطبق / والسندويتشات».

**P3-26.** `CartPanel.tsx` L302–305:
- Replace the per-line `<Badge>` with `<span role="img" aria-label={t('pos.cart.sent')} className="shrink-0"><Icon name="check" className="size-5 text-primary"/></span>`, placed before the line name. New icon `check`: `['M5 12l5 5 9-10']`.
- The order header keeps the single «أُرسل للمطبخ» chip.

**N5** as in §4.

### 5.3 Outside the web groups
- **P3-11 (API part), backend-dev:** list expenses by `expense_date desc, id desc`, with the keyset cursor on `(expense_date, id)`, in `apps/api/src/routes/expenses/service.ts` L101–104 and its cursor encoding. This is a contract change to the pagination cursor, so the architect should confirm it.
- **`packages/shared`: nothing.** P3-14 uses the existing `clearAt`, and every copy change is in the web locales.

---

## 6. Implementation groups (exclusive files, one tree)

| Group | Owns | Items |
|---|---|---|
| **A**: back office + shared UI | `components/ui/**` (new `KpiTile.tsx`, `InstallBanner.tsx`; `icons.tsx`, `Toaster.tsx`, `MoneyInput.tsx`), `components/layout/**` (`BottomTabBar`, `AppShell`, `AdminLayout`, `AuthShell` slot), `styles/index.css` (two utilities), `features/{admin,dashboard,expenses,reports,help}/**` | §1, §2, §3 (component + back office + AuthShell slot), N1–N4, N6, N7, P3-02 (A), P3-05, P3-07, P3-08, P3-09, P3-10, P3-11 (web), P3-12 |
| **B**: POS / KDS / shifts / auth | `features/{pos,kds,shifts,auth}/**` | §3.3 wiring in `PinLogin.tsx`, N5, P3-02 (B), P3-04, P3-06, P3-13…P3-20, P3-22…P3-26 |
| backend-dev | `apps/api/src/routes/expenses/**` | P3-11 (sort) |

Order: A first for `icons.tsx` (`check`, `share`, `addSquare`) and `InstallBanner`/`AuthShell.topStart`, which B consumes. To start in parallel, B can stub the check icon and wire the banner last.
Locales: each group adds only the keys in its namespaces (§7), with targeted Edits, Prettier-clean. A: `nav.*`, `dashboard.*`, `install.*`, `common.*`. B: `pos.*`, `kds.*`, `shifts.*`, `device.*`, `login.*`.

Acceptance (both groups): at 360 × 740 and 390 × 844, AR and EN, the tab bar shows 5 equal tabs with no truncation, an 81 px bar and the pill 12 px below the bar top; the four KPI tiles are equal width with values on one line; no horizontal document scroll (DESIGN-SPEC §2.1). `/pin` at 1280 × 720 shows no page scroll with the corner banner visible.

## 7. Copy table (new or changed keys)

| Key (suggested) | AR | EN | Group |
|---|---|---|---|
| `nav.tabMenu` | القائمة | Menu | A |
| `dashboard.trendUnit` (changed) | صافي المبيعات | Net sales | A |
| `install.title` | ثبّت ضياف للوصول السريع | Install Diyaf for quick access | A |
| `install.body` | يفتح بملء الشاشة من الشاشة الرئيسية، مثل أي تطبيق. | Opens full screen from your home screen, like any app. | A |
| `install.action` | تثبيت | Install | A |
| `install.dismiss` (aria) | إخفاء | Dismiss | A |
| `install.ios.title` | تثبيت ضياف | Install Diyaf | A |
| `install.ios.intro` | أضِف ضياف إلى الشاشة الرئيسية ليفتح بملء الشاشة مثل أي تطبيق. | Add Diyaf to your Home Screen so it opens full screen, like any app. | A |
| `install.ios.step1` / `step1Hint` / `step2` / `step3` | §3.4 table | §3.4 table | A |
| `install.ios.done` | فهمت | Got it | A |
| `pos.sales.clearSearch` | مسح البحث | Clear search | B |
| `pos.cart.emptyTitle` | السلة فارغة | The cart is empty | B |
| `pos.receipt.reprint` (changed) | طباعة نسخة | Print copy | B |
| `kds.clearsIn` / `kds.clearsWhenPaid` | يُزال تلقائيًا خلال {{min}} د / يُزال عند الدفع | Clears in {{min}} min / Clears when paid | B |
| `pos.tables.since` / `sinceHours` | منذ {{min}} د / منذ {{h}} س {{min}} د | {{min}} min / {{h}} h {{min}} min | B |
| `login.unregisteredDevice` | هذا الجهاز غير مسجّل كنقطة بيع. سجّل الدخول كمسؤول لتسجيله. | This browser isn't registered as a POS. Sign in as an admin to register it. | B |
| `device.nameHint` | اكتب اسمًا للجهاز للمتابعة | Enter a device name to continue | B |
| `device.doneTitle` / `device.codeHint` | تم تسجيل الجهاز / سيظهر هذا الرمز في أرقام الفواتير | Device registered / This code appears in invoice numbers | B |

## 8. Decisions for the user
1. **Short tab label «القائمة» / "Menu"** for «قائمة الطعام» on the phone tab bar only (§2). The alternative is 13 px tab labels, which would break the 14 px minimum.
2. **The tab bar grows from 57 to 81 px** (M3 standard), so phone content loses 24 px. It is needed for the 28 px icons and the space above the pill that were asked for.
3. **Install banner on `/pin`** floats in the top-start corner at ≥ 1024 px (zero layout cost) instead of a full-width strip. Confirm it is acceptable that the banner can overlap the staff grid while that grid is scrolled.
4. **P3-11 date sort** needs an API cursor change: do it now, or leave expenses in creation order?
