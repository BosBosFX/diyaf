# Diyaf design spec (M6)

Applies to POS, KDS and back office. **M15 amendments** (back-office shell, form kit, Business settings) are in [`M15-SPEC.md`](M15-SPEC.md), which wins where the two disagree. It **codifies what already exists** (`apps/web/src/styles/index.css` `@theme`, `components/ui/*`) and adds only the few variants the audit needs. Finding IDs refer to [`AUDIT.md`](AUDIT.md).
Tone: calm and clear, "وضوح في كل تفصيل". One primary action per view, destructive actions quiet until confirmed, numbers always readable.

---

## 1. Principles

1. **One primary per region.** A screen region (cart footer, dialog footer, card actions) has at most one `primary` button. Everything else is `outline`, `secondary` or `ghost`.
2. **Destructive actions are quiet, then explicit.** In lists and menus use `danger-ghost` or `danger-outline`. The solid `danger` button appears only as the confirm button of a confirmation step.
3. **State drives emphasis.** The primary action is the user's most likely *next* step for the current state (AUDIT P2-05).
4. **Touch first.** Interactive targets are ≥ 48×48 px (`min-h-12`), and ≥ 56 px for the main POS actions. No hover-only affordances.
5. **Numbers are isolated.** Amounts, dates, codes and counts render LTR inside RTL via the shared components (§6).
6. **Same thing, same look.** POS, KDS and the back office share tokens and components. Only density differs.

## 2. Layout and viewport

| Surface | Design viewport | Budget |
|---|---|---|
| POS / KDS / auth (tablet, landscape) | 1280 × 800 nominal, **design for 1280 × 720** (Android PWA minus status and navigation bars) | Everything essential fits in 720 px with no page scroll; lists scroll internally. |
| POS portrait (secondary) | 800 × 1280 | No horizontal scroll; header controls reachable (P2-15). |
| POS / KDS on a handset (M9, #141) | **device screen** short side < 600 (e.g. 390 × 844, 844 × 390); the window size never decides this | **Blocked**: the device-gate block screen only (ARCHITECTURE §17.3). Any other device with a window < 768 wide (tablet upright, split screen, narrow desktop window): the "needs more width" screen on `/pos/**` and `/kds`. Window height never gates. |
| Back office (tablet/desktop) | 1440 × 900 (works ≥ 768) | Content container `mx-auto max-w-6xl` inside `page-pad`; forms `max-w-3xl`, **start-aligned** (no `mx-auto`), via `FormLayout`; the sticky save bar spans the scroll area and its row matches the form column (M15-SPEC A1, A5). |
| **Back office (phone)** (M9) | **360 × 740 minimum**, also 390 × 844, AR + EN | No horizontal scroll of the document or `#app-content`. See §2.1. |
| Receipt / X / Z | 80 mm paper, 72 mm printable | See §7. |

Structure:
- **POS shell**: header `min-h-16 bg-primary text-white px-4`. Sell screen = category rail **120 px** (start) · item grid (centre, `minmax(10rem,1fr)`) · cart **360–368 px** (end). The offline strip (§5.12) sits under the header and takes height from the content, not from the cart footer.
- **Auth shell** (`AuthShell`):
  - default: logo 72 px + wordmark + tagline;
  - `compact` (used by `/pin`): one row with a 48 px logo and the wordmark, no tagline, card `p-6`, total height ≤ 680 px;
  - two-column pad layout at ≥ 1024 px (P1-03).
- **Z-index**: content 0 · sticky bars 10 · header 20 · dialog/sheet 50 · toasts 60 · device gate overlay 70.
- **Device gate screens** (M9, ARCHITECTURE §17.3): a full-screen `AuthShell compact` with one card: a 48 px line icon, a title `text-2xl font-bold text-ink`, a body `text-lg text-ink-soft`, and full-width stacked `lg` buttons (primary first). The "needs more width" (`narrow`) screen has a symmetric two-arrows-outward icon, one message for every cause (rotate or widen) and no buttons.

### 2.1 Phone (back office)
Applies to `/login`, `/admin/**` and `/help/**` below 768 px. **360 CSS px is the minimum supported width.** Design and check at 360 × 740 and 390 × 844, in Arabic and English, with realistic amounts (up to `9,999,999.99` with the riyal sign).
- **No sideways page scroll.** `document.documentElement` and `#app-content` never scroll horizontally. **No safety nets**: never put `overflow-x-hidden` or `overflow-x-clip` on `html`, `body`, `#root`, `#app-content`, `.page-pad` or a page root. Fix the element that overflows. `AppShell`'s content `ScrollArea` carries `min-w-0`.
- **Allowed internal horizontal scrollers** (and only these): `Table` boxes, the chip rows of `Tabs` and `DateRangeFilter` (in `ScrollFade`), and Help Markdown table and code boxes. Each scrolls inside its own box. Every flex or grid ancestor between it and `#app-content` gets `min-w-0`, so the box can't widen the page (WCAG 2.2 SC 1.4.10 exception for data tables).
- **Grids and flex rows**: every grid or flex child that holds text, an `Amount`, a table or a control gets `min-w-0`. Text that can't wrap (emails, VAT/CR numbers, device codes, URLs) uses `truncate` (inside a `min-w-0` parent) or `[overflow-wrap:anywhere]`. Amounts never break mid-number.
- **KPI and summary tiles** (M11, replaces the M9 one-per-row rule; details and the fit table in [`M11-SPEC.md`](M11-SPEC.md) §1): KPI and summary tiles (Dashboard, Expenses summary, report totals) use the shared `components/ui/KpiTile.tsx` in `grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4` at every width, so phones get **two equal columns**. Money and count tiles are the same width and the same value size (no `col-span-2`, no `money` prop). The value is `whitespace-nowrap` at `text-xl` below `sm` (`text-lg` in text-currency mode), `sm:text-3xl lg:text-2xl xl:text-3xl`; the label is `text-sm sm:text-base line-clamp-2`; the hint is `mt-auto` so hints line up along a row.
- **Bottom tab bar** (M11; measurements in [`M11-SPEC.md`](M11-SPEC.md) §2, ARCHITECTURE §15.8.3): **81 px** tall without a safe area, a 12 px gap above the 36 × 64 pill, a 28 px icon, a `text-sm font-medium` label (no bold on active), and equal tabs (`min-w-0 flex-1 basis-0`), so all 5 tabs fit at 360 in AR and EN with nothing cut off. The Menu tab reads «القائمة» / "Menu"; the page title stays «قائمة الطعام».
- **Lists → cards**: list pages render `ListCards`/`ListCard` when `useBreakpoint() === 'phone'` (items, staff, devices, expenses, and any other row list wider than 2–3 narrow columns). Narrow tables (categories, stations) may stay tables if they fit at 360.
- **Data tables**: report tables (every `REPORT_KINDS` page: journal, trial balance, P&L, VAT return, sales reports) use `Table stickyHeader stickyFirstColumn` and scroll inside their box. The first column stays at the inline start (right in Arabic).
- **Forms**: one column below `md` (`grid gap-4 md:grid-cols-2`), labels above, controls `w-full`. Dialog forms are bottom sheets (§5.8). Filter rows stack (`sm:grid-cols-2` at most below `md`).
- **Inputs**: every `input`, `select` and `textarea` is ≥ 16 px (`text-base`) at every width, so the browser never zooms on focus.
- **Targets**: ≥ 44 px is the floor at 360 (the design standard stays 48 px, §1). Inline links inside prose are exempt (WCAG 2.5.8).
- **PageHeader**: title `text-2xl md:text-3xl` with `[overflow-wrap:anywhere]`; the actions row wraps under the title, and below `sm` it is full width with `flex-1` buttons.
- **Help**: prose `[overflow-wrap:anywhere]`; tables and code blocks in `overflow-x-auto` boxes; chapter list and chapter one at a time (ARCHITECTURE §16.4).
- **Login**: the `AuthShell` card is full width with `p-5` at 360, and the `LangToggle` and Help link never overlap the logo.

## 3. Tokens

Existing (keep, in `@theme`):

| Token | Value | Use |
|---|---|---|
| `primary` | `#0B6653` Deep Green | primary buttons, selected states, headings, POS/KDS header |
| `primary-dark` | `#084D3F` | pressed primary, text on `primary-soft` |
| `primary-soft` | `#E3F0EC` | selected tile fill, info alerts, pressed ghost |
| `ink` | `#172A2A` | body text |
| `ink-soft` | `#5B6B6B` | secondary text (5.1:1 on ivory, 4.6:1 on sand-soft: OK for ≥ 14 px) |
| `sand` | `#D9B779` | accent: dashed borders, warn badges, KDS "preparing" header, offline pill. **Never as text colour** (1.9:1 on white). |
| `sand-soft` | `#F3E8D0` | secondary buttons, warn alerts, info summary boxes |
| `ivory` | `#F8F5EE` | app background |
| `line` | `#E6E0D2` | borders, dividers |
| `danger` | `#B3261E` | destructive text/borders, errors (6.5:1 on white) |

Additions (add to `@theme`; nothing else is new):

| Token | Value | Use |
|---|---|---|
| `--color-danger-soft` | `#F7E4E2` (≈ `danger/10` on white, as a solid) | danger alert fill, `danger-outline` pressed state |
| `--color-live` | `#7FD3B5` | "live/connected" dot on the green header (3.2:1 on primary as a graphic) |
| `--shadow-bar` | `0 -4px 12px rgb(23 42 42 / 0.06)` | sticky bottom bars |
| `--color-line-strong` (M15) | `#8C8473` | borders of `input`, `select`, `textarea` only: 3.7:1 on white, 3.4:1 on ivory (WCAG 1.4.11). Cards and dividers keep `line`. |
| focus ring | `ring-2 ring-primary/40 ring-offset-2 ring-offset-ivory` (`focus-visible:` only) | every focusable control |

Radius (existing): `rounded-xl` 16 px (chips, inner boxes), `rounded-2xl` 20 px (buttons, inputs, keys), `rounded-3xl` 28 px (cards, dialogs, tiles), `rounded-full` (pills, badges, avatars).

Elevation: cards `border border-line bg-white` (no shadow) · tiles `shadow-sm` · dialogs `shadow-xl` · toasts `shadow-lg`.

Contrast reference (checked): white/primary 6.9 · primary/ivory 6.4 · primary/primary-soft 5.9 · ink/sand 7.9 · danger/white 6.5 · danger/danger-soft 5.5 · ink-soft/ivory 5.1. **Fails**: white on `white/15` over primary (Lock button) is 4.4. Use `bg-white/15 text-white font-bold` at ≥ 18 px (large text) or a `border-white/40` outline.

## 4. Typography

Font: Tajawal 400/500/700 (Arabic and Latin), already self-hosted.

| Role | Class | px | Notes |
|---|---|---|---|
| Display amount (pay "amount due") | `text-6xl font-bold` | 60 | `tabular-nums` |
| Page title | `text-3xl font-bold text-primary` | 30 | admin `PageHeader`; POS page titles `text-2xl` |
| Section / dialog title | `text-xl font-bold` | 20 | dialogs `text-primary`, cards `text-ink` |
| KDS item | `text-xl font-medium` | 20 | ticket label `text-2xl font-bold` |
| Body / buttons / inputs | `text-lg` (POS) · `text-base` (admin) | 18 / 16 | |
| Secondary | `text-sm text-ink-soft` | 14 | **minimum size for Arabic UI text** (no `text-xs` outside the receipt) |

Arabic rules:
- Line height: paragraphs and multi-line labels `leading-relaxed` (1.625); single-line UI labels `leading-snug` (1.375). Avoid `leading-tight` on any Arabic text that can wrap: it clips harakat (أُ, إ).
- Don't letter-space Arabic. Don't use italics for Arabic (cart line notes use quotes plus ink-soft, not `italic`).
- Truncate with `truncate` or `line-clamp-2`, never by clipping the box height.
- **Digits are Latin everywhere** (`0–9`), including inside Arabic sentences and hints: `15 رقمًا`, `من 4 إلى 6 أرقام`, `15%`. No Arabic-Indic digits (٠–٩) in UI strings (P2-16). Inputs accept Arabic-Indic (٠–٩) and Persian (۰–۹) digits and normalise them to 0–9 as you type; ID fields (VAT, CR, address numbers) also drop spaces and dashes, and the length limit applies after normalisation. Rules per field type: M15-SPEC B12 (`lib/digits.ts`).
- Percent: write `15%` in the source string.

## 5. Components

### 5.1 Button (`components/ui/Button.tsx`)

Base: `inline-flex items-center justify-center gap-2 rounded-2xl font-medium transition-colors` + the focus ring. No `opacity` for disabled (M15).

| Variant | Classes | When |
|---|---|---|
| `primary` | `bg-primary text-white active:bg-primary-dark` | the one next step (Pay, Save, Send when pending, Approve, Confirm payment) |
| `secondary` | `bg-sand-soft text-ink active:bg-sand` | low-stakes alternatives in a group of equals (quick tenders, cash in/out tiles) |
| **`outline`** (new) | `bg-white text-primary border border-line active:bg-primary-soft` | secondary actions next to a primary: Hold, Print, Receipt, Cancel in dialogs |
| `ghost` | `bg-transparent text-primary active:bg-primary-soft` | tertiary and text-like actions: Back, Change user, Show details, Edit in tables |
| `danger` | `bg-danger text-white active:opacity-90` | **only** the confirm button of a destructive confirmation (Delete in `ConfirmDialog`, Cancel order in its dialog) |
| **`danger-outline`** (new) | `bg-white text-danger border border-danger/40 active:bg-danger-soft` | destructive entry points that must stay visible: Refund on sale cards, Remove line, Close shift tile |
| **`danger-ghost`** (new) | `bg-transparent text-danger active:bg-danger-soft` | row actions in tables (Delete, Revoke device), Cancel order in the cart header |

Sizes:

| Size | Classes | Use |
|---|---|---|
| `md` (default) | `min-h-12 px-6 text-lg` (admin: `text-base`) | everywhere |
| `lg` | `min-h-14 px-6 text-xl font-bold` | POS cart primary, Confirm payment, receipt "New order" |
| `xl` | `min-h-16 text-2xl font-bold` | KDS bump (P3-15 allows `min-h-14`) |

No size below 48 px. Icon-only buttons are `size-12` with an `aria-label`.

Order in a footer or action row: secondary actions first, primary at the **inline-end** (left in RTL, right in LTR). In a row of card actions, destructive goes last with `ms-4` separation.

States (M15, details in M15-SPEC B10): *busy* (`busy` prop): keep the variant colours and the width, show a 16 px spinner plus the `…ing` label (`جارٍ الحفظ…`), `aria-busy`, not clickable. *disabled*: a solid neutral look, never opacity: filled variants `bg-line text-ink-soft`, outline variants `border-line bg-white text-ink-soft`, ghost variants `text-ink-soft`; explain why nearby when it isn't obvious (helper text, AUDIT P3-23).

POS cart footer hierarchy (P2-05):

| Order state | Primary (`lg`, full width) | Secondary row (`outline`) |
|---|---|---|
| Takeaway / delivery, editable | `دفع · <total>` / `Pay · <total>` | Send to kitchen, Hold |
| Dine-in, has unsent lines | `إرسال للمطبخ` / `Send to kitchen` | Pay, Hold, Bill |
| Dine-in, nothing pending | `دفع · <total>` | Hold, Bill |
| Billed (read-only) | `دفع · <total>` | Reopen |
| Held (read-only) | `استئناف` / `Resume` | none |

### 5.2 Inputs (`Input`, `Textarea`, `MoneyInput`, `Select`, `FormField`)

- Control: `min-h-12 rounded-2xl border bg-white px-4 text-lg text-ink`; `border-line-strong` (M15) → focus `border-primary ring-2 ring-primary/30`; error `border-danger` (+ `aria-invalid`).
- Label above: `text-base font-medium text-ink mb-1`. Required fields: no asterisk; optional fields say `(اختياري) / (optional)`.
- Hint below: `text-sm text-ink-soft mt-1`. Error replaces the hint: `text-sm text-danger mt-1`, starting with a 16 px alert icon.
- LTR content (email, phone, VAT/CR numbers, SKU, prices): `dir="ltr"` and `rtl:text-right`, so it aligns with Arabic labels.
- Money: currency suffix inside the field, `text-ink-soft` at the inline-end (existing `MoneyInput`).
- Validation is always in-page (`noValidate` on forms). Never use native bubbles (P2-22). **Timing (M15, built by `useForm`; state machine in M15-SPEC B11):** an error appears only on blur of an edited field or on Save, never while typing; once shown, it clears live as soon as the value is valid; Save with errors focuses and scrolls to the first invalid field.
- Suffixes (`%`, currency) sit inside the field at the inline-end; percent fields are `w-32`. Text areas with a `maxLength` show a live `n/max` counter at the inline-end under the field (M15-SPEC B15).
- Disabled: `bg-ivory text-ink-soft border-line`.

### 5.3 Chips and filter chips

- Filter chip: `min-h-12 rounded-full px-5 text-base font-medium border border-line bg-white text-ink`; selected `bg-primary text-white border-primary`.
- In a scrolling row, wrap with `ScrollFade` (existing) and scroll the active chip into view.
- Choice chips in sheets (modifiers, tables): `min-h-14 rounded-2xl border-2 px-4 text-start`; unselected `border-line bg-white`; selected `border-primary bg-primary-soft font-bold`; plus a **24 px indicator** at the inline-start: a radio ring for single choice, a rounded-square check for multi (P2-06).

### 5.4 Segmented control and tabs (`Tabs` in `PageHeader.tsx`, cart order type)

- Track: `inline-flex rounded-2xl bg-ivory p-1 border border-line` (`w-full` in the cart).
- Segment: `min-h-12 flex-1 rounded-xl px-4 text-base font-medium whitespace-nowrap`; selected `bg-primary text-white`; unselected `bg-transparent text-ink active:bg-primary-soft`.
- Labels never wrap or truncate. If they don't fit, the control takes its own row (P1-04).
- Tabs with counts: `gap-2` inside the tab plus a count badge (§5.7). Never a margin on the number.

### 5.5 Cards and tiles

- Card (`Card`): `rounded-3xl border border-line bg-white p-5 sm:p-6`; title `text-xl font-bold mb-4`.
- KPI card: label `text-sm text-ink-soft`, value `text-3xl font-bold text-primary tabular-nums`, delta `text-sm text-ink-soft`.
- POS item tile: `rounded-3xl bg-white shadow-sm overflow-hidden`. Media box `relative aspect-[4/3] overflow-hidden bg-sand-soft`, image `absolute inset-0 size-full object-cover`, placeholder centred. Body `p-3`: name `text-base font-bold leading-snug line-clamp-2`, price `text-lg font-bold text-primary`. Pressed: `scale-[0.98] bg-primary-soft`.
- Table tile (POS floor): free `bg-primary-soft border-primary/30`, occupied `bg-sand-soft border-sand`, awaiting payment `bg-danger-soft border-danger/40` with `text-danger` status. Text never relies on colour alone: the status word is always printed.
- Summary box (dialog context, P2-08): `rounded-2xl bg-sand-soft px-4 py-3 text-base text-ink`.

### 5.6 NumPad and PinPad

- Grid `grid-cols-3 gap-3`, `dir="ltr"` (phone order 1-2-3 on top).
- Key: `min-h-16 rounded-2xl bg-white border border-line shadow-sm text-3xl font-medium text-ink active:bg-primary-soft` on any surface (P2-01).
- Bottom row: NumPad `. 0 ⌫`; PinPad `مسح الكل / Clear · 0 · ⌫`. The backspace key is the icon `⌫` with `aria-label` `حذف رقم / Delete digit`. Don't use the word "حذف" on a key (it is the destructive Delete elsewhere).
- PIN dots: 16 px rings `border-2 border-primary`, filled `bg-primary`; the number of dots follows the PIN length entered (min 4, max 6), not always 6.
- PIN error: one fixed-height line under the dots (`min-h-6 text-danger text-base`) plus attempts left in `text-sm text-ink-soft`. No layout jump.

### 5.7 Badges

Base `inline-flex items-center rounded-full px-3 py-1 text-sm font-medium` (existing `Badge`).

| Tone | Classes | Meaning (examples) |
|---|---|---|
| `green` | `bg-primary-soft text-primary-dark` | open, active, paid, ready, balanced |
| `sand` | `bg-sand-soft text-ink` | held, in kitchen, preparing, offline, cash |
| `gray` | `bg-line/70 text-ink-soft` | inactive, never, neutral info |
| `danger` | `bg-danger-soft text-danger` | awaiting payment, refunded, failed, cancelled |

- **Count badge** (tabs, columns): `min-w-7 h-7 rounded-full px-2 text-base font-bold tabular-nums inline-grid place-items-center`; `bg-white/20 text-white` on a primary tab, otherwise `bg-ivory text-ink`.
- **Status pill on the green header** (sync / KDS connection): `min-h-12 rounded-full px-4 text-base font-medium` with a 10 px dot: synced `bg-primary-soft text-primary-dark` + primary dot; live (KDS) mint `--color-live` dot; pending `bg-sand-soft text-ink` + spinner; offline `bg-sand text-ink` + ink dot; failed `bg-danger text-white`.

### 5.8 Dialogs and sheets (`Dialog`)

- `center` (confirmations, short forms): `max-w-md rounded-3xl bg-ivory`. `sheet` (forms, pickers): slides from the inline-end, `max-w-xl h-dvh rounded-s-3xl`.
- Header `px-6 py-4 border-b border-line`: title `text-xl font-bold text-primary`, close `size-12` icon button at the inline-end.
- Body `px-6 py-5`, scrolls.
- Footer `px-6 py-4 border-t border-line bg-white rounded-b-3xl` (centre variant; P3-01). Buttons: Cancel `outline` first, primary or danger at the inline-end. Footer buttons `min-w-32`.
- Context first: approval dialogs show what is being approved and the amount (P2-08).
- Destructive confirm: title states the action (`إلغاء الطلب`), the body states the consequence in one sentence, the confirm button repeats the verb (`إلغاء الطلب`, not `نعم`), and the cancel button says what stays (`إبقاء الطلب / Keep order`).
- Backdrop `bg-ink/40`. Escape and backdrop close the dialog, except while busy.

### 5.9 Date range filter (new `components/ui/DateRangeFilter.tsx`)

- A row of filter chips (§5.3): `اليوم · أمس · آخر 7 أيام · هذا الشهر · الشهر الماضي · تاريخ مخصص` / `Today · Yesterday · Last 7 days · This month · Last month · Custom dates`.
- A summary text beside the chips: `من <DateTime date> إلى <DateTime date>` / `From … to …` (`text-base text-ink-soft`).
- "Custom dates" reveals the two native `type="date"` inputs (§5.2). Range presets use the Riyadh business date helpers in `features/reports/dates.ts`. URL params are unchanged.

### 5.10 Toasts and alerts

- Toast (`Toaster`): bottom-centre, `max-w-md min-h-12 rounded-2xl px-5 py-2 text-base text-white shadow-lg`; success `bg-primary`, error `bg-danger`; close button `size-12`. Auto-dismiss: success 3 s, error 6 s (errors stay while hovered or focused). `offset` prop (`bottom-4` default, `bottom-24` above sticky bars). At most 3 stacked; the newest is at the bottom.
- Alert (`Alert`, inline): `rounded-2xl px-4 py-3 text-base` + 20 px icon; tones `danger` (`bg-danger-soft text-danger`), `warn` (`bg-sand-soft text-ink`), `info` (`bg-primary-soft text-primary-dark`). Put an inline alert next to the action that caused it (inside the sticky save bar, at the top of the dialog body), never below the fold.

### 5.11 Tables (`Table`, `Th`, `Td`)

- Container `rounded-3xl border border-line bg-white overflow-x-auto`.
- `Th`: `px-4 py-3 text-sm font-medium text-ink-soft bg-ivory/60 border-b border-line`. `Td`: `px-4 py-3 border-b border-line/70`.
- Alignment prop `align: 'start' | 'end'` emits **one** class. Numeric columns: header and cells `text-end tabular-nums whitespace-nowrap` (P2-02).
- `whitespace-nowrap` for dates, codes, references, status badges and amounts. Text columns `min-w-40` (P2-20).
- Totals row: `bg-primary-soft/50 font-bold`. Negative financial values `text-danger` in `(1,234.00)` form in accounting reports.
- Row actions at the inline-end: Edit `ghost`, Delete `danger-ghost` (§5.1).

### 5.12 Empty, loading, error, offline

| State | Pattern |
|---|---|
| Empty (page) | `EmptyState`: sand line icon 48 px, title `text-xl font-bold`, one-line body `text-ink-soft`, optional action (`outline` or `primary` if it's the obvious next step). Dashed sand border card. |
| Empty (inside a panel / column / list) | `EmptyState size="compact"`: icon 32 px, `py-6`, no border, centred in the area. |
| Empty because of filters | Body says why, plus a `مسح عوامل التصفية / Clear filters` `outline` button. |
| Loading | `Skeleton` blocks shaped like the content (`bg-line/60 animate-pulse rounded-2xl`): 4 KPI cards, 6 table rows, 8 tiles. A text "جارٍ التحميل…" only for loads under 300 ms or inside buttons. |
| Error (load) | `Alert tone="danger"` with the reason (translated) and `إعادة المحاولة / Retry` (`outline`). |
| Error (field) | §5.2. |
| Offline (POS) | Sand pill in the header **plus** a 40 px strip under the header: `bg-sand-soft text-ink text-base px-4`, cloud-off icon, copy in AUDIT P2-14. On reconnect with a drained queue: success toast. |
| Reconnecting (KDS) | Board greyed (`opacity-60`), bump disabled, banner `bg-sand-soft`: `جارٍ إعادة الاتصال… / Reconnecting…` (existing behaviour; keep). |

### 5.13 Switch

Track `h-8 w-14 rounded-full` (`bg-line` → `bg-primary`), knob 24 px; the whole label row is the target (`min-h-12`). The knob moves toward the inline-end when on (mirrors in RTL; current behaviour is correct). The label always states the on-meaning (`فعّال / Active`, `طباعة الإيصال تلقائيًا`). In table cells, the column header names the meaning.

## 6. Bidi and number rules

### 6.1 Date and time: `components/ui/DateTime.tsx` + `lib/format.ts`

```ts
// lib/format.ts
export function formatDateParts(iso: string, lang: string): { date: string; time: string };
// ar: { date: '2026-11-20', time: '12:46' }   (Latin digits, 24 h, no Arabic letters)
// en: { date: '20 Nov 2026', time: '12:46' }
```
```tsx
// <DateTime iso={…} kind="datetime" | "date" | "time" className? />
// renders <bdi dir="ltr" className="tabular-nums whitespace-nowrap">2026-11-20 · 12:46</bdi>
```
- Every rendered date or time goes through `<DateTime>`. `formatDateTime()` remains only for `title` attributes and CSV.
- Date only: `2026-11-20` (AR) / `20 Nov 2026` (EN). Period: `من 2026-11-01 إلى 2026-11-20` / `From … to …`, each date its own `<DateTime>`.
- The time format is pending user question Q2. If 12-hour is chosen, render the time in a **separate** `<bdi>` (auto direction) so `م/ص` stays outside the LTR isolate.

### 6.2 Amounts: `Amount` (existing)

- Always `<Amount halalas>`: `<bdi dir="ltr" class="tabular-nums">`. Negative values keep the minus inside the isolate (`-29.60`); accounting reports use parentheses (§5.11).
- Inside dense lists where the currency is stated once (receipt columns, cart lines, modifier deltas, quick tenders), show the number without currency: `61.00`, `+18.00`.
- Currency position is user question Q1. Change it only in `formatHalalas` (shared), never per screen.

### 6.3 Meta lines (`type · table · time`)

Build them from elements, never from a joined string:
```tsx
<span>{typeLabel}</span><Sep /><bdi dir="ltr">{tableName}</bdi><Sep /><DateTime iso={…} />
// Sep = <span aria-hidden className="mx-1.5 text-ink-soft">·</span>
```
Codes and identifiers (`P01-7`, `P01-000123`, `T1`, VAT and CR numbers, phone, email) are always in `<bdi dir="ltr">`.

### 6.4 Logical CSS gotcha

`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*` and `end-*` resolve against the **element's own** direction. On an element with `dir="ltr"` inside RTL, `ms-2` becomes margin-left (bug P2-10). Put spacing on the parent (`gap-*`) or on a wrapper `span` without `dir`.

## 7. Receipt and 80 mm printouts (extends ARCHITECTURE §11.6)

- Geometry and fonts as §11.6: 72 mm content, Tajawal, body 10 pt, English labels 8.5 pt, title and grand total 13 pt bold, line-height 1.3, black on white only.
- **Amount column = line totals only** (bold, 10 pt). Modifier rows live in the name column: `+ نص / Half (+18.00)` at 8.5 pt, the delta in `<bdi dir="ltr">`. Line discount shows as `خصم / Discount (−2.00)` in the name column (P1-02).
- Qty line `1 × 61.00` under the name (existing).
- Dates on receipts and X/Z: `2026-11-20` and `HH:mm:ss` (receipt), via `formatDateParts`; never the localised `ar-SA` string (P1-01).
- Labels: one term per concept across UI and receipt (§9).
- On-screen action bar (receipt, X/Z): fixed bottom `bg-white border-t border-line shadow-bar`, buttons per AUDIT P3-20, `LangToggle` at the inline-start.

## 8. KDS specifics

- Header `min-h-16 bg-primary`; controls 48 px.
- Columns New (white header) / Preparing (sand header) / Ready (primary header); count badge per §5.7.
- Ticket: label `text-2xl font-bold text-primary` · **station chip** (P1-05) · type and table on one line `text-base text-ink-soft` · elapsed pill `text-xl font-bold rounded-2xl px-3` (ok `bg-primary-soft`, warn ≥ 10 min `bg-sand text-ink`, late ≥ 20 min `bg-danger text-white`) and a 2 px border in the same tone.
- Line rows `min-h-12`, item `text-xl`, modifiers `text-base text-ink-soft`, notes `text-base font-medium text-danger`.
- Bump button `min-h-14 text-xl font-bold` (`primary`). Ready tickets show the clear hint (P3-14) instead of a button.

## 9. Copy glossary (use these exact terms)

| Concept | AR | EN |
|---|---|---|
| Dine-in / Takeaway / Delivery | في المطعم / سفري / توصيل | Dine-in / Takeaway / Delivery |
| Send to kitchen | إرسال للمطبخ | Send to kitchen |
| Hold / Resume | تعليق / استئناف | Hold / Resume |
| Bill (mark awaiting payment) | الفاتورة | Bill |
| Pay / Confirm payment | دفع / تأكيد الدفع | Pay / Confirm payment |
| Print / Print copy | طباعة / طباعة نسخة | Print / Print copy |
| New order | طلب جديد | New order |
| Refund / Credit note | استرداد / إشعار دائن | Refund / Credit note |
| Approve (manager) | موافقة | Approve |
| Incorrect PIN | الرمز السري غير صحيح | Incorrect PIN |
| Lock (POS and KDS PIN sessions) | قفل | Lock |
| Log out (admin password session) | تسجيل الخروج | Log out |
| Revoke device | إيقاف الجهاز | Revoke device |
| Delete (row action) | حذف | Delete |
| Remove (line, image) | إزالة | Remove |
| Delete digit (keypad, aria only) | حذف رقم | Delete digit |
| Offline / Synced / Pending n | غير متصل / تمت المزامنة / بانتظار: n | Offline / Synced / Pending: n |
| Net VAT refundable / Net loss | صافي الضريبة القابلة للاسترداد / صافي الخسارة | Net VAT refundable / Net loss |
| Clear filters | مسح عوامل التصفية | Clear filters |
| Retry | إعادة المحاولة | Retry |
