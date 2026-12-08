# Diyaf UX audit (M6.1)

Auditor: ux-designer · Date: 2026-11-20 · Build: local prod stack (M6.0 screenshot set)
Companion: [`DESIGN-SPEC.md`](DESIGN-SPEC.md) (tokens, scales, component variants). Every fix below references it.

**Screenshots** are cited relative to the M6.0 baseline folder
`/tmp/claude-1000/-home-besafx-Desktop-diyaf/0f1058ff-0b6a-4040-8ee1-79254c495c8b/scratchpad/ux-baseline/`
(`ar/…` Arabic, `en/…` English; POS/KDS/auth 1280×800, back office 1440×900). The folder is temporary: the M6.4 re-shoot must reuse the same file names.

**Ranking**: **P1** blocks a convincing demo or causes errors · **P2** clearly hurts usability or brand · **P3** nice to have.
**Effort**: S ≤ half a day · M ≈ 1 day · L > 1 day. **Group**: which parallel work package owns the fix (see §5).

Summary: **5 × P1, 27 × P2, 26 × P3**, plus 6 out-of-scope proposals (§6).

Overall verdict: the brand is applied faithfully (Deep Green, Sand, Ivory, Tajawal, generous radii) and the POS core flow is short (takeaway cash = items + 3 taps + print). What hurts the demo is a handful of **bidi and layout bugs that look like corrupted data** (scrambled dates, a receipt whose amount column doesn't add up, a squashed order-type control, two identical KDS tickets), plus **inconsistent action hierarchy**: destructive actions in brand green or as solid red on every row, primary buttons that don't follow the order state, and number-pad keys that are invisible on ivory.

---

## 1. Verdicts on the six known issues

| # | Issue | Verdict | Finding |
|---|---|---|---|
| 1 | Reload drops the PIN session and returns to `/pin` | By design (PIN JWT in memory, ARCHITECTURE §4). The cost is that the cashier **loses their place**: after re-PIN they always land on `/pos`, even if they were mid-payment or on a receipt. Fixable without an architecture change (return-to route). Persisting the session needs an architecture decision → proposal X1. | P2-24 |
| 2 | `/pos/orders` meta line scrambled ("2026/11/T1 · 20") | Confirmed. The same root cause also scrambles the X/Z report and the A4 print header. | **P1-01** |
| 3 | X report re-asks approval over a blank grey page | Confirmed. The gate is on the report route, so the dialog floats over nothing and returns on re-entry. | P2-09 |
| 4 | Sticky save bar covers the last field on `/admin/settings` | Confirmed. The save error also renders below the fold, and the toast collides with the bar. | P2-17 |
| 5 | Login uses native browser validation bubbles | Confirmed in code (`AdminLogin.tsx`: `type="email"` + `required`). The bubble follows the browser locale (English on an Arabic screen) and is unstyled. | P2-22 |
| 6 | KDS Ready tickets stay after the order is paid | **Expected timing, not a bug.** Decision #87: a ticket paid *before* it was bumped to Ready clears at `readyAt + 5 min`; the capture paid every order first and bumped later (`ar/117`). `kds-feed.ts` sweeps on a timer, so the tickets do clear. In the demo order of events (step 3: Ready → then pay) the ticket clears at payment. UX gap: nothing tells the kitchen the ticket will leave on its own. | P3-14 |

---

## 2. Core-flow tap counts (cashier, landscape tablet)

| Flow | Today | After fixes |
|---|---|---|
| Takeaway, cash, exact | items + **Pay → Exact → Confirm** (+ system print dialog) → New order | Same count. Pay becomes the primary button with the total on it (P2-05). |
| Takeaway, card | items + Pay → Add card → Confirm. A dead `0.00` cash line stays on screen. | Same count, without the dead line (P2-12). |
| Dine-in from Tables | table → items → Send. Later: table → Pay → … | Same. The guests stepper gets a label (P2-07). |
| Dine-in from Sell | Dine-in → table field → table → items → Send | Same. |
| Discount above threshold | Discount → 20% → reason (keyboard) → Apply → **pick manager** → PIN (4–6) → Enter | −1 tap: the pick step is skipped when there is a single approver (P2-08). |
| Refund | Sales → Refund → reason → Continue → pick manager → PIN → Enter → print | −1 tap (P2-08). |

Tap counts are already good. The wins are in clarity, not in fewer taps.

---

## 3. Findings

Format: **ID [Group] Title** — Route · Screenshots · Problem · Fix · Files · Effort.

### P1: blocks a convincing demo or causes errors

**P1-01 [A → B, D, E] Dates and meta lines are scrambled by bidi**
- Routes: `/pos/orders` (Active and Paid tabs), `/pos/shift/report/:id?kind=x|z`, `/admin/reports/*` print header.
- Screenshots: `ar/80-pos-orders-active.png` ("في المطعم · 20 · 2026/11/T1، 12:46 م"), `ar/89-pos-orders-paid-list.png`, `ar/103b-report-shift-x-tall.png` and `ar/112b-report-shift-z-tall.png` ("/2026/11 20م 12:45"), `ar/128-admin-report-vat-return-print-a4.png` ("تاريخ الإصدار /2026/11 20p 12:49").
- Problem: in Arabic, `formatDateTime()` returns `20‏/11‏/2026، 12:46 م` (RLM marks plus the Arabic "م"). This string scrambles in two ways:
  - when it is joined with LTR tokens through `' · '` (the table name `T1`), the digits merge into one LTR run;
  - when it is forced into `<bdi dir="ltr">` (`print/ShiftReport.tsx:51`), the RLM-ordered parts reverse.
  On the orders page, the table and the day number swap places ("T1" next to "20"), so a cashier can misread the table. On the Z report the demo audience sees broken dates (demo step 5).
- Fix:
  1. Add `formatDateParts(iso, lang)` and a `<DateTime iso kind="datetime|date|time" />` component (DESIGN-SPEC §6.1).
     - Arabic output: `2026-11-20 · 12:46`, Latin digits, 24-hour time, no Arabic letters inside, rendered in a single `<bdi dir="ltr">`.
     - English output: unchanged (`20 Nov 2026, 12:46`) inside `<bdi dir="ltr">`.
     - The date part matches the receipt (`2026-11-20`).
  2. Meta lines are built from **separate elements**, never `[…].join(' · ')` of mixed-direction strings: `<span>{type}</span><Sep/><bdi dir="ltr">{table}</bdi><Sep/><DateTime/>`.
  3. Replace every `formatDateTime` render site with `<DateTime>`:
     - Group B: `OrdersPage.tsx` lines 109/180/254, `SalesPage.tsx:108`, `ShiftPage.tsx` lines 32/100, `SyncPill.tsx`.
     - Group D: `StaffPage.tsx:124`, `DevicesPage.tsx` lines 34/128, `ReportDisplay.tsx:106` (pass the ISO string, not the formatted text) and `print/A4Report.tsx`; also the dashboard subtitle (`20-11-2026` → `2026-11-20`).
     - Group E: `print/ShiftReport.tsx:51`.
  4. A4 header period: `من 2026-11-01 إلى 2026-11-20` / `From 2026-11-01 to 2026-11-20`, with each date in its own `<bdi>`.
- Files: `apps/web/src/lib/format.ts`, new `components/ui/DateTime.tsx` (A); the call sites above.
- Effort: M (A: S, call sites: S per group).

**P1-02 [E] Receipt: modifier prices sit in the amount column, so the invoice appears not to add up**
- Route: `/pos/receipt/:id` (screen and print).
- Screenshots: `ar/87b-receipt-simplified-split-tall.png` (كبسة دجاج **61.00**, then 18.00 and 8.00 underneath in the same column, total 77.00), `ar/94b-receipt-credit-note-tall.png` (10.00 + 6.00 lines), `en/87b-…`.
- Problem: the line amount (61.00) already includes the modifiers. Printing 18.00 and 8.00 in the same right-hand money column invites the customer, or anyone reviewing the tax invoice, to add 61 + 18 + 8. This is the ZATCA-labelled document of demo step 3.
- Fix: the amount column carries **only line totals** (bold). Modifier rows move into the name column as `+ نص / Half (+18.00)`: 8.5 pt regular, the delta in `<bdi dir="ltr">`, no value in the amount column. Keep the `1 × 61.00` unit line. Model and wording are unchanged; only the layout in `Receipt80mm.tsx` changes. The print copy uses the same component, so check it in Chrome's 80 mm print preview.
- Files: `apps/web/src/features/pos/receipt/Receipt80mm.tsx`.
- Effort: S.

**P1-03 [E] PIN pad overflows the tablet viewport: the Sign-in button and "Change user" fall below the fold**
- Route: `/pin` (step 2: pad).
- Screenshots: `ar/41-auth-pin-pad-empty.png` (Sign-in ends at y≈757, "تغيير الموظف" clipped at y=800), `ar/42-auth-pin-pad-wrong-pin.png` (the error pushes Sign-in to y=757–805, cut off), `en/41-…`.
- Problem: `AuthShell` stacks a 72 px logo, the name, the tagline and a padded card, about 840 px tall. In an installed Android PWA the status and navigation bars leave roughly **1280 × 728** CSS px (to be confirmed on the demo tablet, Q3). On that viewport the cashier's first action of the demo (step 2) needs a scroll.
- Fix (DESIGN-SPEC §2, layout budget ≤ 680 px):
  - `AuthShell` gets a `compact` prop for `/pin`: logo 48 px in a single row with the wordmark, no tagline, card `p-6`.
  - On the pad step, use a two-column card at ≥ 1024 px width:
    - start column: avatar, name, "أدخل رمز PIN", dots, error line, then "تغيير الموظف / Change user" as `Button variant="ghost"` (min-h-12);
    - end column: keypad (keys 64 px tall, DESIGN-SPEC §5.6) and Sign in.
  - The error is a fixed-height line (`min-h-6 text-danger`, no box), so nothing jumps.
  - Keypad bottom row: `مسح الكل / Clear`, `0`, and a `⌫` icon with `aria-label="حذف رقم / Delete digit"`. This matches `NumPad` and frees the word "حذف" for destructive actions.
- Files: `components/layout/AuthShell.tsx`, `features/auth/PinLogin.tsx`, `features/auth/PinPad.tsx`.
- Effort: M.

**P1-04 [B] Cart header: the order-type control wraps, clips and collapses after "Send"**
- Route: `/pos`, `/pos/order/:id`.
- Screenshots:
  - `ar/45-pos-sell-empty-cart.png` ("في\nالمطعم" wraps);
  - `ar/62-pos-sell-order-sent-to-kitchen.png` (the "في المطبخ" chip squeezes the three pills into circles that overlap);
  - `en/62-pos-sell-order-sent-to-kitchen.png` ("Takeaw" clipped, "Dine-\nin");
  - `ar/66-pos-type-dinein-table-chosen.png`.
- Problem: the ticket chip, kitchen chip, three type pills and "Cancel order" share one 368 px row with `text-sm px-1`. This is the main control of demo step 2 and it looks broken.
- Fix (keep the M5 acceptance: ≥ 6 of 8 lines visible at 1280×800):
  - **Row 1** (44 px): ticket chip `P01-1` + kitchen-status chip + spacer + `إلغاء الطلب / Cancel order` as `Button variant="danger-ghost"`, `text-base`.
  - **Row 2** (48 px): full-width segmented control (DESIGN-SPEC §5.4):
    - three equal segments, `whitespace-nowrap text-base font-medium`;
    - selected: `bg-primary text-white`;
    - unselected: `bg-white text-ink border border-line`;
    - track: `bg-ivory p-1 rounded-2xl`.
  - Compensate the height: delete the separate "عرض التفاصيل" row (44 px). The **Total row becomes the toggle** (tap target ≥ 48 px, chevron icon, `aria-expanded`).
  - Acceptance:
    - no label truncates in AR or EN;
    - nothing overlaps in any status (draft, sent, held, billed);
    - ≥ 6 lines visible at 1280×800 and ≥ 5 lines at 1280×720.
- Files: `features/pos/CartPanel.tsx`.
- Effort: M.

**P1-05 [C] KDS: one order split across stations shows two identical tickets**
- Route: `/kds` (filter "All stations").
- Screenshots: `ar/75-kds-board-new-tickets.png` and `ar/117-kds-board-all-ready.png` (two cards both titled **P01-1 · سفري**), `en/76-kds-board-new-preparing-ready.png`.
- Problem: tickets are per order × station (decision #84), but the card never names the station. In demo step 2 the demo audience sees "the same order twice", and a cook can double-prepare.
- Fix: when the filter is All, or the ticket's station differs from the filter, show a station chip on the header row after the ticket label (`bg-sand-soft text-ink text-base px-3 py-1 rounded-full`):
  - copy `المشروبات` / `Drinks Bar` (the station name in the current language);
  - for the null station: `عام / General`.
  - When the order has more than one ticket, add a muted line `جزء من طلب مقسّم على محطتين` / `Part of an order split across 2 stations`.
- Files: `features/kds/TicketCard.tsx`, `features/kds/KdsPage.tsx` (pass the station-name map; stations are in Dexie), i18n (A).
- Effort: S.

### P2: clearly hurts usability or brand

**P2-01 [A, E] Number-pad keys are invisible on ivory surfaces**
- Routes: `/pos/pay/:id`, discount, cash in/out and manager-PIN dialogs.
- Screenshots: `ar/83-pos-pay-screen-empty.png`, `ar/86-…split…`, `ar/57-pos-discount-dialog-percent.png`, `ar/98-pos-cash-in-dialog.png`, `ar/61-pos-manager-approval-wrong-pin.png`.
- Problem: keys are `bg-ivory` and the page or dialog is also ivory, so the digits float with no affordance. On the PIN page (white card) the keys are visible, so the same key looks different on different screens.
- Fix: keys use `bg-white border border-line shadow-sm active:bg-primary-soft rounded-2xl min-h-16 text-3xl` on any surface (DESIGN-SPEC §5.6). Apply the same style to `PinPad` (group E).
- Files: `components/ui/NumPad.tsx` (A), `features/auth/PinPad.tsx` (E).
- Effort: S.

**P2-02 [A → D] Numeric table headers don't line up with their numbers**
- Routes: every report, `/admin/expenses`.
- Screenshots: `ar/124-admin-report-vat-return.png` ("الضريبة" header ≈200 px away from its values), `ar/127-admin-report-profit-loss.png`, `en/124-…` ("Amount" header centred, values flush right).
- Problem: `Th` hardcodes `text-start` and `ReportTable` adds `text-end`. Both utilities end up in the same class list and `text-start` wins, so headers stay at the start while the cells are end-aligned.
- Fix: `Th`/`Td` take `align?: 'start' | 'end'` and emit exactly one alignment class. Numeric columns use `align="end"` on header and cells, plus `tabular-nums whitespace-nowrap`.
- Files: `components/ui/Table.tsx` (A), `features/reports/ReportTable.tsx`, `features/expenses/ExpensesPage.tsx` (D).
- Effort: S.

**P2-03 [A → D] Destructive row actions look like normal links (brand green)**
- Routes: `/admin/menu` categories, `/admin/modifiers`, `/admin/stations`, `/admin/tables`, `/admin/staff`, `/admin/expenses`, `/admin/devices`, item image "Remove".
- Screenshots: `ar/20-admin-menu-categories.png`, `ar/22-admin-modifiers.png`, `ar/24-admin-stations.png`, `ar/26-admin-tables.png`, `ar/28-admin-staff.png`, `ar/11-admin-expenses-list.png`, `ar/131-admin-devices-registered.png` (إلغاء الجهاز), `ar/17-admin-menu-item-edit-form.png` (إزالة).
- Problem: "تعديل" and "حذف" are the same green text side by side. Revoking a device or deleting an expense, which reverses an accounting entry, has the same weight as Edit.
- Fix:
  - New `Button` variants (DESIGN-SPEC §5.1): `danger-ghost` (text-danger, `active:bg-danger/10`, min-h-12 px-4) for row actions, and `outline` for neutral secondary actions.
  - Order within a row: Edit (`ghost`), then Delete (`danger-ghost`) at the far inline-end, with a 16 px gap.
  - The confirm step stays `ConfirmDialog` with the filled `danger` button.
  - Devices: the action copy becomes `إيقاف الجهاز / Revoke device`. "إلغاء الجهاز" reads as "cancel the device".
- Files: `components/ui/Button.tsx` (A); `features/admin/{CategoriesPanel,ModifiersPage,StationsPage,FloorPage,StaffPage,DevicesPage}.tsx`, `components/ui/ImageUpload.tsx` (A), `features/expenses/ExpensesPage.tsx` (D).
- Effort: S.

**P2-04 [B] POS item tiles render square instead of 4:3: only 8 items fit on screen**
- Route: `/pos`.
- Screenshots: `ar/45-pos-sell-empty-cart.png` (photo area 183×183), `ar/47-pos-sell-category-drinks.png` (placeholder tiles 137 px tall next to 183 px photos, so the names and prices sit at different heights).
- Problem: `<div class="aspect-[4/3]">` grows to the photo's intrinsic 1:1 ratio, because `min-height:auto` lets content override `aspect-ratio`. The result is 2 rows of 4 visible.
- Fix: `relative aspect-[4/3] w-full overflow-hidden bg-sand-soft` on the wrapper, `absolute inset-0 size-full object-cover` on the `img`. Expected result at 1280×800: 3 full rows (12 items), and photo and placeholder tiles align.
- Files: `features/pos/ItemGrid.tsx`.
- Effort: S.

**P2-05 [B] Cart primary action ignores the order state**
- Route: `/pos`.
- Screenshots: `ar/62-pos-sell-order-sent-to-kitchen.png` (every line sent, yet "إرسال للمطبخ" is still the big green button and "دفع" is sand), `ar/51-…`.
- Problem: the cashier's next step is not the most prominent button. For takeaway, Pay already auto-sends to the kitchen (`settleOrder`), so Pay is the main path.
- Fix (DESIGN-SPEC §5.1 hierarchy):
  - **Takeaway/delivery**: primary full-width `دفع · 118.40 ر.س` / `Pay · SAR 118.40` (`min-h-14 text-xl`); secondary row: Send (outline), Hold (outline).
  - **Dine-in with unsent lines**: primary `إرسال للمطبخ / Send to kitchen`; secondary: Pay, Hold, Bill.
  - **Dine-in, nothing pending**: primary `دفع · total`; Send is hidden.
  - Read-only billed: primary Pay, secondary Reopen.
- Files: `features/pos/CartPanel.tsx`.
- Effort: S.

**P2-06 [B] Modifier sheet: the Add button shows no price and choices give no single/multi cue**
- Route: `/pos` modifier sheet.
- Screenshots: `ar/49-pos-modifier-sheet-empty.png`, `ar/50-pos-modifier-sheet-chosen.png`.
- Problem: the cashier can't confirm the line price before adding. Single-choice and multi-choice options look identical. The delta reads `+ر.س 18.00`.
- Fix:
  - CTA `إضافة للطلب · 61.00 ر.س` / `Add to order · SAR 61.00` (live total × qty).
  - A 24 px indicator at the inline-start of each option: radio circle for single choice, rounded-square check for multi choice; selected = primary fill with a white mark.
  - Delta `+18.00` (`<bdi dir="ltr">`, text-ink-soft, no currency).
  - The group hint "مطلوب · اختر واحداً" stays.
- Files: `features/pos/ModifierSheet.tsx`.
- Effort: S.

**P2-07 [B] Dine-in guests stepper has no label and starts at 0**
- Screenshot: `ar/66-pos-type-dinein-table-chosen.png` (a bare "− 0 +" next to "طاولة T1").
- Fix: a label before the stepper, `الضيوف / Guests` (text-sm text-ink-soft), on the same 48 px row. `0` displays as `—` until set. The stored value is unchanged.
- Files: `features/pos/CartPanel.tsx`.
- Effort: S.

**P2-08 [B] Manager approval: no context, an extra tap, login copy**
- Routes: discount, refund, cash out, close with variance, X report.
- Screenshots: `ar/59-pos-manager-approval-pick.png`, `ar/60-…pin.png`, `ar/61-…wrong-pin.png`, `ar/93-pos-refund-manager-approval.png`, `ar/100-pos-cash-out-manager-approval.png`, `ar/111-pos-close-shift-manager-approval.png`.
- Problem:
  - the manager can't see what they are approving;
  - with one approver, the "choose" step is a wasted tap;
  - the submit button says "دخول" (Sign in);
  - the error says "بيانات الدخول غير صحيحة" (invalid login credentials).
- Fix:
  - `ManagerPinDialog` gets a `context: ReactNode` prop, shown under the title as a sand-soft summary box (`bg-sand-soft rounded-2xl px-4 py-3 text-base`):
    - discount: `خصم 20% على الطلب · −29.60 ر.س` / `20% order discount · −SAR 29.60`;
    - refund: `استرداد الفاتورة P01-000007 · 22.00 ر.س`;
    - cash out: `سحب نقد · 20.00 ر.س`;
    - close: `إغلاق الوردية بفرق −532.40 ر.س`;
    - X report: `عرض تقرير X للوردية الحالية`.
  - With exactly one approver, open directly on the PIN step; a `تغيير / Change` ghost button appears only when there are 2 or more.
  - Submit `موافقة / Approve`; error `الرمز السري غير صحيح / Incorrect PIN`.
- Files: `features/pos/ManagerPinDialog.tsx`, callers `CartPanel.tsx`/`DiscountDialog.tsx`, `sales/SalesPage.tsx`, `features/shifts/{CashDialog,ShiftClosePage,ShiftReportPage}.tsx`.
- Effort: M.

**P2-09 [B] X report approval appears over a blank grey page and asks again on re-entry** (known #3)
- Route: `/pos/shift/report/:id?kind=x`.
- Screenshot: `ar/102-pos-x-report-manager-approval.png`.
- Fix:
  - Ask for approval **on the Shift page** (dialog over the shift screen, context from P2-08), then `navigate(url, { state: { approvedBy } })`.
  - `ShiftReportPage` treats router state as approved, and remembers the approval in memory per `shiftId` until Lock/logout. This is still a screen-only gate (decision #90), so no architecture change.
  - Direct entry or reload without approval renders the report frame (header + "تقرير X يتطلب موافقة المدير / X report needs manager approval" card + primary `طلب الموافقة / Request approval`) instead of a blank overlay.
  - Add the `LangToggle` to the report and receipt action bars (they have none today).
- Files: `features/shifts/ShiftPage.tsx`, `features/shifts/ShiftReportPage.tsx`.
- Effort: S/M.

**P2-10 [B] Orders tab counts are glued to their labels ("نشطة6")**
- Screenshots: `ar/80-pos-orders-active.png`, `ar/114-pos-orders-active-empty.png` (EN `en/80` is fine).
- Cause: `ms-2` on a `<bdi dir="ltr">` resolves to margin-*left* inside an RTL button, so the gap lands on the outside.
- Fix: the tab is `inline-flex items-center gap-2`. The count is a pill (DESIGN-SPEC §5.7 count badge): `min-w-7 rounded-full px-2 text-base tabular-nums`, `bg-white/20` when selected, `bg-ivory` otherwise. Spec rule: never put logical spacing on an element whose `dir` differs from its parent.
- Files: `features/pos/OrdersPage.tsx:58`.
- Effort: S.

**P2-11 [B] Closed/Paid tab: a single card stretches to full height**
- Screenshot: `ar/96-pos-orders-closed-list.png` (a 480 px card with its content floating in the middle).
- Fix: add `content-start` to `ul.grid.h-full` (`OrdersPage.tsx:87, 151`).
- Effort: S.

**P2-12 [B] Pay screen: quick-tender grid breaks, dead tender lines, inconsistent amounts**
- Screenshots: `ar/83-pos-pay-screen-empty.png` ("المبلغ بالضبط" wraps to 2 lines, "100" alone on a full-width row), `ar/86-pos-pay-split-cash-card.png` (cash "30" next to card "47.00"), `ar/88-pos-pay-card-only.png` (a `0.00` cash line left over).
- Fix:
  - Quick tenders in `grid grid-cols-3 gap-2`, each `min-h-14 text-lg`; the first cell is `بالضبط · 4.00` / `Exact · 4.00`.
  - Tender amounts always show 2 decimals once the line loses focus.
  - "Add card" with an untouched `0.00` cash line replaces that line instead of adding a second one.
  - `العودة إلى الطلب / Back to order` becomes `Button variant="ghost"` (min-h-12).
- Files: `features/pos/pay/PayPage.tsx`.
- Effort: S/M.

**P2-13 [B] Destructive actions dominate POS lists and dialogs**
- Screenshots: `ar/54-pos-line-dialog-actions.png` (solid red "إزالة" is the strongest button in the dialog), `ar/90-pos-sales-list.png` and `ar/89-pos-orders-paid-list.png` (a solid red "استرداد" on every card).
- Fix:
  - Line dialog: Remove becomes `danger-outline` (DESIGN-SPEC §5.1), placed last, 16 px apart from the others; the other actions become `outline`, not sand.
  - Sales and Paid lists: Refund becomes `danger-outline`, Receipt becomes `outline`.
  - The refund itself stays behind the reason dialog + manager PIN.
- Files: `features/pos/LineDialog.tsx`, `features/pos/sales/SalesPage.tsx`, `features/pos/OrdersPage.tsx`.
- Effort: S.

**P2-14 [B] Offline mode is a small corner pill: easy to miss in demo step 4**
- Screenshots: `ar/104-pos-offline-badge-empty-cart.png`, `ar/106-pos-offline-pending-counter.png`.
- Fix:
  - Keep the pill, and add a 40 px full-width strip under the POS header while offline: `bg-sand-soft text-ink text-base`, cloud-off icon, copy:
    - `أنت تعمل دون اتصال. تُحفظ الطلبات على هذا الجهاز وتُزامَن تلقائيًا عند عودة الاتصال.`
    - `You're offline. Orders are saved on this device and sync automatically when the connection returns.`
  - On reconnect, when the pending count drains to 0: success toast `تمت مزامنة العمليات المعلّقة / Pending changes synced`.
- Files: `features/pos/PosLayout.tsx`, `features/pos/SyncPill.tsx`.
- Effort: S.

**P2-15 [B] Portrait tablet layout is broken** (secondary target)
- Screenshots: `ar/46-pos-sell-portrait-empty-cart.png`, `ar/53-pos-sell-portrait-cart.png`, `en/53-…`.
- Problem: the header overflows horizontally (user name cut, Lock and language off-screen), the category rail is gone, and the items show as one column of 290 px tiles.
- Fix, below 1024 px width:
  - header: nav labels scroll in a `ScrollFade`; Lock and language stay pinned at the end;
  - categories become a horizontal chip row (`ScrollFade`, 48 px chips) under the header;
  - grid of 2 columns;
  - cart stays in the inline-end column at 340 px.
  - Acceptance at 800×1280: no horizontal scroll, every header control reachable.
- Files: `features/pos/PosLayout.tsx`, `features/pos/SellPage.tsx`, `features/pos/ItemGrid.tsx`.
- Effort: M.

**P2-16 [A] Mixed digit systems in one sentence**
- Screenshots: `ar/31-admin-settings-form.png` ("١٥ رقماً، يبدأ وينتهي بالرقم 3"), `ar/29-admin-staff-form.png` ("من ٤ إلى ٦ أرقام"), `ar/52-…totals…` ("ضريبة القيمة المضافة ١٥٪").
- Problem: the app uses Latin digits everywhere (amounts, receipt, decision #29), so Arabic-Indic digits in hints look like a different product.
- Fix: replace with Latin digits in `ar.json` keys: `validation.vat/cr/pin/password/digits4/digits5`, `settings.vatHint/crHint`, `staff.passwordHint/pinHint`. The VAT label `١٥٪` comes from the shared receipt/totals labels: ask accounting-zatca-specialist to render it as `15%` (Latin). Rule in DESIGN-SPEC §4.
- Files: `i18n/locales/ar.json`; `packages/shared/src/receipt/labels.ts` (if that is where `١٥٪` lives, owned by accounting-zatca-specialist).
- Effort: S.

**P2-17 [D] Settings: the save bar covers fields and save errors are off-screen** (known #4)
- Screenshots: `ar/31-admin-settings-form.png` (the bar floats over "حد موافقة المدير" with only a 90 % ivory wash), `ar/33-admin-settings-saved-toast.png` (the toast collides with the bar), `ar/34-admin-settings-error-toast.png` (the error banner sits under the branch card, below the fold).
- Fix:
  - Full-bleed bar: `sticky bottom-0 z-10 border-t border-line bg-white/95 backdrop-blur px-6 py-3 shadow-[0_-4px_12px_rgb(23_42_42/0.06)]`.
    - Inline-start: dirty hint `لديك تغييرات غير محفوظة / You have unsaved changes` (text-ink-soft).
    - Inline-end: Save (primary).
  - The form gets `pb-28`; inputs get `scroll-mb-28` so a focused field scrolls above the bar.
  - The save error shows inside the bar as `Alert tone="danger"` with a Retry action.
  - `Toaster` gets an `offset` prop (`bottom-24` on this page).
- Files: `features/admin/SettingsPage.tsx` (D), `components/ui/Toaster.tsx` (A).
- Effort: S.

**P2-18 [D] Negative report totals keep a "due/profit" label**
- Screenshots: `ar/124-admin-report-vat-return.png` ("صافي الضريبة المستحقة −1,729.64"), `ar/127-admin-report-profit-loss.png` ("صافي الربح −24,063.36", "مجمل الربح −2,922.27").
- Problem: in demo step 5 the owner reads a negative "VAT due" and a negative "profit".
- Fix: when the value is < 0:
  - VAT: label `صافي الضريبة القابلة للاسترداد` / `Net VAT refundable`, absolute value, plus badge `لصالح المنشأة / In your favour` (green tone);
  - P&L: `صافي الخسارة` / `Net loss` and `مجمل الخسارة` / `Gross loss`, value in `text-danger`.
  - Financial negatives elsewhere render in parentheses `(2,922.27)`.
  - Wording to be confirmed by accounting-zatca-specialist.
- Files: `features/reports/{model.ts,ReportDisplay.tsx,cells.tsx}`, i18n (A).
- Effort: S.

**P2-19 [D] The trial balance "Balanced" status is a tiny chip**
- Screenshot: `ar/126-admin-report-trial-balance.png` ("متوازن" chip, 14 px, next to the buttons).
- Problem: demo step 5 is literally "trial balance (balanced)".
- Fix: a full-width `Alert tone="info"` above the table with a check icon:
  - balanced: `الميزان متوازن: إجمالي المدين = إجمالي الدائن = 87,351.53 ر.س` / `Balanced: total debits = total credits = SAR 87,351.53`;
  - unbalanced: `Alert tone="danger"` `غير متوازن: الفرق 12.00 ر.س` / `Not balanced: difference SAR 12.00`.
- Files: `features/reports/ReportDisplay.tsx`.
- Effort: S.

**P2-20 [D] Report cells wrap mid-value**
- Screenshots: `ar/120-admin-report-sales-summary.png` ("2026-11-\n01" on every row), `ar/125-admin-report-journal.png` ("رصيد\nافتتاحي"), `ar/121-admin-report-sales-by-item.png` (item and category names on 2 lines while the numeric columns have slack).
- Fix:
  - `whitespace-nowrap` on date, code, reference, source and amount columns;
  - text columns `min-w-40`;
  - in the daily sales summary, zero-sales days render in `text-ink-soft`, so the real days stand out.
- Files: `features/reports/{ReportTable.tsx,columns.ts}`.
- Effort: S.

**P2-21 [A → D] Date inputs show `mm/dd/yyyy` in the Arabic UI, and there is no quick range**
- Screenshots: `ar/11-admin-expenses-list.png`, `ar/12-…empty-filtered.png` (placeholder "mm/dd/yyyy"), `ar/120…127` ("11/20/2026"), `ar/129-admin-expenses-form-filled.png`.
- Problem: native date inputs follow the browser locale, not our language.
- Fix: a shared `DateRangeFilter` (DESIGN-SPEC §5.9):
  - preset chips `اليوم · أمس · آخر 7 أيام · هذا الشهر · الشهر الماضي` / `Today · Yesterday · Last 7 days · This month · Last month`; the selected chip is primary;
  - a readable summary `من 2026-11-01 إلى 2026-11-20` / `From 2026-11-01 to 2026-11-20` (via `<DateTime kind="date">`);
  - the native inputs stay behind a `تاريخ مخصص / Custom dates` chip.
  - UI only: the URL params are unchanged.
- Files: new `components/ui/DateRangeFilter.tsx` (A); `features/reports/ReportPage.tsx`, `features/reports/dates.ts`, `features/expenses/ExpensesPage.tsx` (D).
- Effort: M.

**P2-22 [E] Admin login uses native validation bubbles** (known #5)
- Screenshot: not capturable (see §4); code `features/auth/AdminLogin.tsx:61–74`.
- Fix:
  - `noValidate` on the form; validate on submit:
    - empty email: `أدخل البريد الإلكتروني / Enter your email`;
    - malformed email: `أدخل بريدًا إلكترونيًا صحيحًا / Enter a valid email address`;
    - empty password: `أدخل كلمة المرور / Enter your password`.
  - Render the errors through `FormField` (border-danger + message), focus the first invalid field, and keep the server banner for wrong credentials.
- Effort: S.

**P2-23 [E] The PIN staff picker offers people who can't use this device**
- Screenshots: `ar/74-auth-pin-kds-device-staff-list.png` (cashiers أحمد and سارة on the kitchen screen), `ar/40-auth-pin-staff-list.png`.
- Problem: a cashier who signs in on the KDS can't bump (403 `user_not_allowed`): an error in front of the demo audience.
- Fix: on KDS devices show only `KDS_ROLES` (owner, admin, manager, kitchen). On POS devices keep the current list, since kitchen-on-POS is valid via `/kds?view=kds` (#94). Under the tiles: `لا يظهر هنا إلا من يمكنه استخدام هذا الجهاز` / `Only staff who can use this device are shown`.
- Files: `features/auth/PinLogin.tsx`.
- Effort: S.

**P2-24 [E] After a reload, re-PIN always lands on `/pos`** (known #1)
- Problem: a cashier on `/pos/pay/:id` or a receipt who reloads (or whose PWA restarts) must re-find the order.
- Fix:
  - `RequireSession` passes `state={{ from: location }}` when redirecting to `/pin`;
  - `PinLogin` navigates to `from` when it is a `/pos/**` or `/kds` path the user's role may open, otherwise to `landingFor()`;
  - the receipt route is included, so an interrupted print can be repeated.
  - No change to token storage. Persisting the session itself is proposal X1 (needs the architect).
- Files: `app/guards.tsx`, `features/auth/PinLogin.tsx`.
- Effort: S.

**P2-25 [B, E, A] Touch targets under 48 px**
- Screenshots: `ar/40-auth-pin-staff-list.png` ("دخول الإدارة", "إعدادات الجهاز": 20 px text links), `ar/41-…` ("تغيير الموظف"), `ar/83-…` ("العودة إلى الطلب"), `ar/51-…` ("إضافة خصم على الطلب" and "عرض التفاصيل" at `min-h-11` = 44 px), the toast close button (40 px).
- Fix:
  - every tappable text becomes `Button variant="ghost"` (min-h-12, px-4);
  - cart buttons go from `min-h-11` to `min-h-12`;
  - the toast close becomes `size-12`.
- Files: `features/auth/PinLogin.tsx` (E), `features/pos/{CartPanel,pay/PayPage}.tsx` (B), `components/ui/Toaster.tsx` (A).
- Effort: S.

**P2-26 [B] Cart line amounts don't align, so the steppers zig-zag**
- Screenshot: `ar/51-pos-sell-cart-many-lines.png` (the "+" buttons shift 7 px between "61.00 ر.س" and "2.00 ر.س" rows).
- Fix: the amount cell `w-24 shrink-0 text-end tabular-nums` (`min-w-16` today, `CartPanel.tsx:292`).
- Effort: S.

**P2-27 [B] The discount dialog applies 0 and hides what it will take off**
- Screenshots: `ar/56-pos-discount-dialog-empty.png` (Apply enabled at 0), `ar/58-pos-sell-cart-discount-applied.png` (the cart row says "خصم: ضيف مميز" with no %).
- Fix:
  - Apply stays disabled until value > 0 and a reason is entered;
  - a live preview line under the value: `الخصم: −29.60 ر.س · الإجمالي بعد الخصم 118.40 ر.س` / `Discount: −SAR 29.60 · New total SAR 118.40`;
  - cart row: `خصم 20% · ضيف مميز` / `20% off · ضيف مميز`;
  - add `aria-label` and tap-to-edit hint.
- Files: `features/pos/DiscountDialog.tsx`, `features/pos/CartPanel.tsx`.
- Effort: S.

### P3: nice to have

| ID | Group | Route / screenshot | Problem → fix | Files | Effort |
|---|---|---|---|---|---|
| P3-01 | A | all dialogs, e.g. `ar/55-pos-line-note-dialog.png`, `ar/92-…refund…` | The white footer has square bottom corners (`sm:rounded-be-3xl` rounds one corner only) → `rounded-b-3xl` on the footer; ivory footer `bg-white/60` → `bg-white`. | `components/ui/Dialog.tsx` | S |
| P3-02 | A | `ar/98-pos-cash-in-dialog.png` vs `ar/57-…` | Cancel is a sand button in some dialogs and plain green text in others → Cancel is always `outline` (DESIGN-SPEC §5.1). | `CashDialog.tsx`, `SalesPage.tsx` refund dialog, `ConfirmDialog.tsx` | S |
| P3-03 | A | admin (keyboard) | No visible focus ring on buttons/links → `focus-visible:ring-2 ring-primary/40 ring-offset-2 ring-offset-ivory` on Button, Tabs, chips. | `Button.tsx`, `PageHeader.tsx` Tabs | S |
| P3-04 | A | `ar/45…`, `ar/76…` | The language toggle (white pill) looks like the active nav item on the green POS/KDS header → on dark headers: `bg-transparent border border-white/40 text-white`. | `LangToggle.tsx` (`tone="onPrimary"`) | S |
| P3-05 | A | `ar/05-admin-dashboard-loading.png`, `ar/07-…`, `ar/10-…` | Loading is a single grey "جارٍ التحميل…" → `Skeleton` blocks shaped like the content (KPI cards, table rows), `bg-line/60 animate-pulse rounded-2xl`. | new `components/ui/Skeleton.tsx`; dashboard, menu, report pages (D) | M |
| P3-06 | A | `ar/91-pos-sales-search-no-match.png`, KDS columns `ar/78-…` | Plain-text empty states next to the `EmptyState` card elsewhere → `EmptyState size="compact"` (icon 32, `py-6`, no border inside panels). | `EmptyState.tsx`; `SalesPage.tsx`, `ShiftPage.tsx`, `KdsPage.tsx` | S |
| P3-07 | A | `ar/31-…`, `ar/17-…` | LTR fields (VAT, CR, phone, email, SKU, prices) sit left-aligned under right-aligned labels in Arabic → `rtl:text-right` on `dir="ltr"` inputs. | `components/ui/Input.tsx`, `MoneyInput.tsx` | S |
| P3-08 | D | `ar/22…`, `ar/24…`, `ar/26…` vs `ar/15…` | Each admin page has its own width (menu full, modifiers ≈900, stations ≈770, tables ≈1020) → one container `mx-auto w-full max-w-6xl` in `AdminLayout`; forms `max-w-3xl`. | `AdminLayout.tsx`, page roots | S |
| P3-09 | D | `ar/06…` header | Logout is a Sand-filled button, the most coloured control in the header → `outline`; sidebar items get 20 px line icons (same stroke as the logo). | `AdminLayout.tsx` | S |
| P3-10 | D | `ar/21-admin-menu-category-form.png`, `ar/25-…` | New sort order defaults to 7/4 while existing rows use 0,10,20… → default `max + 10`. The colour swatch has no selected ring → `ring-2 ring-offset-2 ring-primary`. | `CategoriesPanel.tsx`, `StationsPage.tsx` | S |
| P3-11 | D | `ar/12-admin-expenses-empty-filtered.png`, `ar/130-…` | The empty-filter body says "clear filters" but has no button → `مسح عوامل التصفية / Clear filters` (outline). Rows are sorted by creation, not date → date desc. | `ExpensesPage.tsx` | S |
| P3-12 | D | `ar/08-admin-reports-index.png`, report pages | No way back to the index except the sidebar → breadcrumb `التقارير › ملخص المبيعات` / `Reports › Sales summary` above the title; cards get 24 px icons. | `ReportPage.tsx`, `ReportsListPage.tsx` | S |
| P3-13 | C | `ar/76-…` header | Live dot is Sand (reads as warning) → `#7FD3B5` (mint, 3:1 on primary) when live, Sand when reconnecting. "Tap to enable sound" always shows → after enabling, a 48 px icon toggle with `aria-label`. KDS "تسجيل الخروج" vs POS "قفل" → `قفل / Lock`. | `KdsPage.tsx` | S |
| P3-14 | C | `ar/117-kds-board-all-ready.png` | Ready tickets give no hint they will leave (known #6) → muted footer on Ready tickets: `يُزال تلقائيًا خلال 4 د` / `Clears in 4 min` (from `clearAt`), or `يُزال عند الدفع / Clears when paid`. | `TicketCard.tsx` | S |
| P3-15 | C | `ar/75-…`, `ar/76-…` | Low density: the 64 px full-width bump button + 3-line header = about 3 tickets per column → bump `min-h-14 text-xl`, label · type · table on one line, card `p-3`. Keep 48 px+ targets. | `TicketCard.tsx` | S |
| P3-16 | B | `ar/97…`, `ar/101-…` | "إغلاق الوردية" is a solid red tile next to everyday actions → `danger-outline` tile; keep the blind-count flow as the confirmation. | `ShiftPage.tsx` | S |
| P3-17 | B | `ar/80-pos-orders-active.png` | A billed order (awaiting payment) still has Continue as primary → Pay primary for `billed`, Continue outline. | `OrdersPage.tsx` | S |
| P3-18 | B | `ar/73-pos-tables-grid.png` | The legend dots are 16 px and the grid uses half the width → legend chips at text-sm with 12 px swatches; tiles `grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]`; add the occupied time `منذ 25 د` / `25 min`. | `TableGrid.tsx` | S |
| P3-19 | B | `ar/45…` empty cart | "اضغط على صنف لبدء الطلب" is a single line high up → `EmptyState size="compact"` centred in the list area. | `CartPanel.tsx` | S |
| P3-20 | E | `ar/85-receipt-simplified-cash.png`, `ar/112b-…` | Two filled primaries ("طباعة" + "طلب جديد") and an ambiguous "إعادة طباعة" → order: `طلب جديد / New order` (primary), `طباعة / Print` (outline), `طباعة نسخة / Print copy` (outline), `رجوع / Back` (ghost). Z report: `فتح وردية جديدة` primary, Print outline (Z buttons are group B). | `ReceiptPage.tsx` (E), `ShiftReportPage.tsx` (B) | S |
| P3-21 | E | `ar/94b-receipt-credit-note-tall.png` | The credit note shows "رقم الفاتورة / Invoice No." for its own number → `رقم الإشعار / Credit note No.` (RECEIPT_LABELS: accounting-zatca-specialist). The receipt says "محلي / Dine-in" while the UI says "في المطعم" → one term: `في المطعم`. | `packages/shared/src/receipt/labels.ts` (specialist) | S |
| P3-22 | E | `ar/03-auth-pin-unregistered-device.png` | `/pin` on an unregistered browser silently shows admin login → `Alert tone="info"`: `هذا الجهاز غير مسجّل كنقطة بيع. سجّل الدخول كمسؤول لتسجيله.` / `This browser isn't registered as a POS. Sign in as an admin to register it.` | `AdminLogin.tsx` | S |
| P3-23 | E | `ar/36-device-setup-submit-disabled.png`, `ar/38-…` | The disabled submit gives no reason → hint under the name field: `اكتب اسمًا للجهاز للمتابعة`. The success card buries the code → device code in a 32 px bold chip `P01`, body `سيظهر هذا الرمز في أرقام الفواتير`. | `RegisterDevice.tsx` | S |
| P3-24 | A | `ar/06…` ("أمس: 0.00 ر.س"), sync pill tooltip | Arabic secondary text at 12 px (`text-xs`) is hard to read in Tajawal → minimum 14 px in UI (receipt excluded, it is sized in pt). | `DashboardPage.tsx` (D), `SyncPill.tsx` (B) | S |
| P3-25 | B | `ar/47-pos-sell-category-drinks.png` | Category chips in the 120 px rail break names mid-phrase with tight leading ("المطبق\nوالسندويتشات") → chips `min-h-16 text-base leading-snug [text-wrap:balance]`, 2 lines max, no clipping. | `ItemGrid.tsx` (category rail) | S |
| P3-26 | B | `ar/62-…` | The "أُرسل للمطبخ" chip repeats on every line → one small check icon per sent line (`aria-label`), with the chip kept on the order header. | `CartPanel.tsx` | S |

---

## 4. Capture gaps for the M6.4 re-shoot

- `ar|en/16-admin-menu-items-table.png` shows the **cards** view (identical to 15): the table toggle was not clicked.
- `ar/72-pos-sell-order-billed-readonly.png` shows `/pos/tables`, not the billed read-only cart.
- `ar/64-pos-type-dinein-table-required.png` shows the table picker; the inline "table required" error isn't visible.
- Login validation (P2-22) can be captured once it renders in-page.
- Add a capture at **1280×720** for `/pin`, `/pos` (8-line cart) and `/pos/pay` to verify P1-03/P1-04 against the Android PWA viewport.

---

## 5. Work groups (disjoint files) and order

| Order | Group | Owns (exclusive) | Findings |
|---|---|---|---|
| **1. Must land first** | **A: tokens and shared UI** | `styles/index.css`, `components/ui/**` (new: `DateTime`, `DateRangeFilter`, `Skeleton`; changed: `Button`, `NumPad`, `Table`, `Dialog`, `Toaster`, `EmptyState`, `Input`, `MoneyInput`, `ConfirmDialog`, `ImageUpload`, `PageHeader`), `components/LangToggle.tsx`, `lib/format.ts`, **both `i18n/locales/*.json` (every copy change in this audit, so later groups only reference keys)** | P1-01 (component), P2-01 (NumPad), P2-02, P2-03 (variants), P2-16, P2-17 (Toaster offset), P2-21 (component), P2-25 (Toaster), P3-01…07, P3-24 (tokens) |
| 2 (parallel) | **B: POS and shifts** | `features/pos/**` except `receipt/`, `features/shifts/**` | P1-01 (call sites), P1-04, P2-04…15, P2-25…27, P3-16…19, P3-20 (Z buttons), P3-25, P3-26 |
| 2 (parallel) | **C: KDS** | `features/kds/**` | P1-05, P3-13…15 |
| 2 (parallel) | **D: back office and reports** | `features/{admin,dashboard,expenses,reports}/**`, `components/layout/AdminLayout.tsx`, `print/A4Report.tsx`, `print/a4.ts` | P1-01 (call sites), P2-02/03 (call sites), P2-17…21, P3-05 (pages), P3-08…12 |
| 2 (parallel) | **E: auth, receipt and printouts** | `features/auth/**`, `components/layout/AuthShell.tsx`, `app/guards.tsx`, `features/pos/receipt/**`, `print/ShiftReport.tsx` | P1-01 (ShiftReport), P1-02, P1-03, P2-01 (PinPad), P2-22…24, P2-25 (auth links), P3-20 (receipt), P3-22, P3-23 |
| outside frontend | accounting-zatca-specialist | `packages/shared/src/receipt/labels.ts` | P2-16 (`١٥٪`), P2-18 wording check, P3-21 |

Group A is small (about 1 day) and unblocks everything. If B, C, D and E must start before A merges, they can build against the `DESIGN-SPEC` class strings and swap to the variants afterwards. That causes rework, so it's not recommended. B is the largest group (≈3–4 days) and can be split into B1 sell/cart (`CartPanel`, `ItemGrid`, `ModifierSheet`, `DiscountDialog`, `LineDialog`, `SellPage`, `PosLayout`, `SyncPill`) and B2 orders/pay/shifts (`OrdersPage`, `pay/`, `sales/`, `ManagerPinDialog`, `features/shifts/**`).

---

## 6. Proposals (out of scope: user decision needed)

- **X1. Keep the PIN session across reloads**: e.g. the PIN token in `sessionStorage` with a 15-min idle expiry. This changes ARCHITECTURE §4 (token storage) and its security posture, so it needs the architect. P2-24 already removes most of the pain.
- **X2. KDS "Served/clear" action** to dismiss a Ready ticket manually. This is a new action (today tickets clear by rule #87).
- **X3. New Saudi Riyal symbol** (U+20C1, SAMA 2025) instead of "ر.س". This needs a font that has the glyph (Tajawal doesn't), plus a receipt/ZATCA wording check.
- **X4. Preset discount reasons and quick kitchen notes**, configurable in the back office. This is new data; today both are free text.
- **X5. Demo seed history**: 7–14 days of past sales, so the dashboard's 7-day trend isn't six empty bars (`ar/119`) and the P&L isn't a large loss with refundable VAT (`ar/124`, `ar/127`). This is data, not UI.
- **X6. Card "full amount" one-tap tender** (`بطاقة بالكامل`) on the pay screen. This adds a new tender shortcut; it saves no taps today but is clearer.

## 7. Questions for the user

1. **Currency position in Arabic**: amounts render as `ر.س 25.00` (currency read first). Arabic reading order is usually `25.00 ر.س` (currency visually on the left). Keep the current form or switch? This touches `formatHalalas` in shared.
2. **Time format**: 24-hour `14:05` everywhere (like the receipt), or 12-hour with ص/م? P1-01 assumes 24-hour.
3. **Demo tablet viewport**: what is the effective CSS size of the installed PWA, about 1280×728 once the system bars are counted? P1-03 and P1-04 budget for 720.
4. Approve proposals **X1–X6** or leave them post-MVP?

---

## 8. Sign-off (M6.4)

Reviewer: ux-designer · 2026-11-20.

- **Before**: `ux-baseline/…`. **After**: `ux-after/…`, both under the same scratchpad folder as above.
- The after set is **renumbered** (e.g. orders 80 → 83, pay 83 → 86), so the after paths below are given in full.
- I reviewed every screen a P1/P2 finding touched and skimmed the rest for regressions.

**Result: 29 fixed, 3 partly fixed, 0 not fixed** (P1: 4 fixed, 1 partly · P2: 25 fixed, 2 partly). **6 new P2 regressions, 0 new P1.**

**Verdict: ship after the listed fixes.** The partly-fixed items and R1–R6 are each effort S (about 1 day for group B and E together). Nothing blocks a convincing demo, but R1 (minus signs in the wrong place) and R4 (receipt time) are on screens the demo audience will look at closely.

### 8.1 P1 / P2 status

| ID | Status | After screenshot | Note |
|---|---|---|---|
| P1-01 bidi dates | Fixed | `ux-after/ar/83-pos-orders-active.png`, `ar/116b-report-shift-z-tall.png`, `ar/132-admin-report-vat-return-print-a4.png` | `2026-11-20 · 6:06 م`; meta segments isolated; A4 period reads "من … إلى …". |
| P1-02 receipt modifiers | Fixed | `ar/91b-receipt-simplified-split-tall.png` | `+ نص / Half (+18.00)` in the name column; the amount column holds line totals only. See R4 for the time line. |
| P1-03 PIN pad fit | Fixed | `ar/43-auth-pin-pad-empty-720.png`, `ar/44-auth-pin-pad-wrong-pin.png` | Two-column card fits **1280×720** with about 85 px to spare; the error line causes no jump; links are 48 px buttons. |
| P1-04 cart header | **Partly** | `ar/65-…sent-to-kitchen.png`, `en/65-…`, `ar/54-…many-lines.png`, `ar/55-…many-lines-720.png` | Header fixed (two rows, no clipping in AR or EN, nothing overlaps after Send). Line budget: 6 lines at 800 (pass), only **4 full lines at 720** (target ≥ 5), and names now truncate (R3). **Fix:** move "إضافة خصم على الطلب" from its own 52 px row to a `ghost` button in header row 1 next to "إلغاء الطلب", and show "شامل الضريبة ⃁ 19.31" as a sub-line inside the Total toggle. That frees about 70 px, so 5 lines fit at 720. |
| P1-05 KDS station | Fixed | `ar/79-kds-board-new-preparing-ready.png`, `ar/121-kds-board-all-ready.png` | Station chip plus "جزء من طلب مقسّم على محطتين". See R6 for the Served button. |
| P2-01 keypad keys | Fixed | `ar/86-pos-pay-screen-empty.png`, `ar/61-…discount…percent.png`, `ar/63-pos-manager-approval-pin.png` | |
| P2-02 header alignment | Fixed | `ar/128-admin-report-vat-return.png`, `ar/131-…profit-loss.png` | |
| P2-03 admin destructive | Fixed | `ar/21-admin-menu-categories.png`, `ar/135-admin-devices-registered.png` ("إيقاف الجهاز") | |
| P2-04 tile aspect | Fixed | `ar/54-…`, `ar/65-…` | 4:3; photo and placeholder tiles align. |
| P2-05 primary by state | Fixed | `ar/65-…`, `en/65-…`, `ar/69-pos-type-dinein-table-chosen.png` | `دفع · ⃁ 118.40` is primary for takeaway; Send is primary for dine-in with pending lines. See R2. |
| P2-06 modifier sheet | Fixed | `ar/53-pos-modifier-sheet-chosen.png` | Radio/check indicators, `+18.00` deltas, price on the CTA. |
| P2-07 guests label | Fixed | `ar/69-…` | |
| P2-08 approval context | Fixed | `ar/63-…`, `ar/106-pos-x-report-manager-approval.png` | Context box, single approver goes straight to the PIN, "موافقة". See R1 for the minus. |
| P2-09 X report gate | Fixed | `ar/106-…` | The dialog now sits over the Shift page. |
| P2-10 tab counts | Fixed | `ar/83-…`, `ar/100-pos-orders-closed-list.png` | |
| P2-11 stretched card | Fixed | `ar/100-…` | |
| P2-12 pay screen | **Partly** | `ar/86-…`, `ar/90-…split…`, `ar/92-pos-pay-card-only.png` | 3-column grid, no dead cash line, 2-decimal amounts. In AR, "بالضبط · 4.00" touches the chip edges (EN fits). **Fix:** the exact chip is two lines (`بالضبط` text-sm over `4.00` text-lg), or `px-2 text-base whitespace-nowrap`. |
| P2-13 POS destructive | Fixed | `ar/58-pos-line-dialog-actions.png`, `ar/94-pos-sales-list.png` | |
| P2-14 offline strip | Fixed | `ar/110-pos-offline-pending-counter.png` | |
| P2-15 portrait | **Partly** | `ar/57-pos-sell-portrait-cart.png`, `en/57-…` | No horizontal overflow, chip row, 2-column grid. The 210 px cart leaves line names at 4–6 letters ("كبسة …", "Chicke…") and "إرسال للمطبخ" wraps. **Fix:** see R3 (two-row lines in a narrow cart); secondary buttons `whitespace-nowrap text-base`. |
| P2-16 digits | Fixed | `ar/32-admin-settings-form.png`, `ar/30-admin-staff-form.png` | |
| P2-17 settings bar | Fixed | `ar/32-…`, `ar/35-admin-settings-error-toast.png` | The error and Retry sit in the bar; the dirty hint shows. |
| P2-18 negative labels | Fixed (code) | `ar/128-…`, `ar/131-…` | The demo history makes VAT due and profit positive now, so the "VAT credit" and "Net loss" labels can't be seen; the keys exist (`netVatCredit`, `netLoss`). |
| P2-19 TB banner | Fixed | `ar/130-admin-report-trial-balance.png` | |
| P2-20 cell wrapping | Fixed | `ar/124-admin-report-sales-summary.png`, `ar/129-…journal.png` | |
| P2-21 date presets | Fixed | `ar/124-…`, `ar/128-…`, `ar/12-admin-expenses-list.png` | |
| P2-22 login validation | Fixed | `ar/02-auth-login-validation-error.png` | |
| P2-23 PIN staff filter | Fixed | `ar/77-auth-pin-kds-device-staff-list.png` | |
| P2-24 return-to route | Fixed (code) | not visual | `guards.tsx` passes `state.from`; the idle lock (X1) returns to `from`. |
| P2-25 touch targets | Fixed | `ar/41-…`, `ar/43-…`, `ar/65-…` | |
| P2-26 amount column | Fixed | `ar/54-…` | |
| P2-27 discount dialog | Fixed | `ar/60-…`, `ar/61-…`, `ar/65-…` | Apply is disabled at 0; preview line; cart row `خصم 20% · ضيف مميز`. See R1. |

### 8.2 New regressions

| ID | Rank | Screen | Problem | Fix | Group |
|---|---|---|---|---|---|
| R1 | P2 | `ar/61-pos-discount-dialog-percent.png` (preview), `ar/63-pos-manager-approval-pin.png` (context box) | Negative amounts inside Arabic sentences break: the minus lands after the number or next to the sign (visually "29.60 ⃁ –" / "–⃁ 29.60"). The cart row (`⃁ -29.60`) is correct. Cause: amounts interpolated as plain text into `t()` strings. | Render amounts through `<Amount>` (`Trans` components), or wrap every interpolated money value in FSI…PDI (U+2068/U+2069) in the formatter used for i18n params. One rule: `⃁ −29.60` as a single LTR isolate. | B (+A if the formatter changes) |
| R2 | P2 | `ar/69-pos-type-dinein-table-chosen.png` | The secondary "دفع · ⃁ 53.00" in the 3-button row wraps, leaving an orphan "·" on its own line. | The amount appears only on the primary button; secondary Pay reads `دفع / Pay`; secondary row `whitespace-nowrap`. | B |
| R3 | P2 | `ar/54-…many-lines.png` ("مشروب غا…", "ليمون بالن…"), `ar/57-…portrait-cart.png`, `en/57-…` ("Chicke…") | Cart line names truncate to a few letters, worse than before. The stepper plus the wider amount column leave about 90 px (landscape) or about 40 px (portrait). | Line name `line-clamp-2` instead of `truncate`; amount column `w-20`; when the cart is narrower than 380 px, put stepper and amount on a second row under the name. | B |
| R4 | P2 | `ar/91b-receipt-simplified-split-tall.png`, `en/91b-…` | The receipt time reads "6:07 م / PM": the meridiem appears twice and the bidi mixes into "PM / 6:07 م". | Print one value, `6:07 م` (AR-first bilingual receipt), or two isolated parts `6:07 م / 6:07 PM`. Same rule on the X/Z "وقت الطباعة". | E (labels: specialist) |
| R5 | P2 | `ar/90-pos-pay-split-cash-card.png`, `ar/92-…`; `PayPage.tsx` `cardFull()` | "بطاقة بكامل المبلغ / Card, full amount" silently replaces every row, including a cash amount the cashier already typed (e.g. 30.00 handed over). | No blocking confirm (it costs a tap). Show an undo toast for 6 s when a non-zero row was replaced: `تم استبدال الدفعات بالبطاقة · تراجع` / `Replaced with card for the full amount · Undo`. Disable the button when the only row is already card for the full amount. | B |
| R6 | P2 | `ar/79-…`, `ar/121-…` (Ready column) | The Served button reads "قُدِّم" ("was served"), a status not an action, and is the same solid primary as Start/Ready, so the optional step looks mandatory. | Label `تم التقديم` / `Mark served`, `outline` variant, `min-h-14`. Keep solid primary for Start/Ready only. | C |

Minor (P3, deferred with the other P3s):
- the cash-movement toast overlaps the approval dialog's Approve button (`ar/106-…`);
- the dashboard chart caption "(صافي المبيعات بـ ⃁)" spacing (`ar/123-…`).

### 8.3 Extras (X1–X6)

- **Riyal sign** (X3/#130): renders crisply at every size, from the 60 px "amount due" (`ar/86-…`) to the 10 px receipt (`ar/91b-…`). It sits on the **left** of the number in AR and EN with a normal space, as SAMA specifies. It inherits the text colour (green on totals, ink on lists, red on discounts) and has no baseline jump. Only issue: negatives inside sentences (R1).
- **Preset discount reasons** (X4): `ar/61-…`, `ar/60-…`. Chips are 48 px with the selected state in primary, under an "أسباب جاهزة" label. With 6 reasons they wrap to a second row that sits partly under the footer (scrollable, acceptable). Move the free-text "السبب" field directly under the chips so typing a custom reason doesn't need a scroll.
- **Card full amount** (X6): `ar/86-…`, `en/86-…`, `ar/92-…`. Clear `outline` button next to Add card. The result is clean (one card row, no dead cash row). Needs the R5 undo.
- **KDS Served** (X2): the button is visible on Ready tickets, see R6. **Served badges on the POS are not in the after set**; capture `/pos/orders` and `/pos/tables` with a served dine-in order in the next run.
- **Demo history H01** (X5): the dashboard trend now has 7 real bars (`ar/123-admin-dashboard-with-data.png`) and the P&L shows a profit. The devices page lists H01 as a locked demo-history device (`ar/135-…`): good, no revoke action on it.
- **PIN across reloads + 15-min idle lock** (X1): not visual; code reviewed only (guards pass `from`, reason `idle`).
- **1280×720**: PIN pad passes (`ar/43-…`). Pay screen passes (`ar/88-pos-pay-cash-change-720.png`). Sell screen passes for reachability (Pay visible) but fails the 5-line density target (P1-04 partly).

---

## 9. M11 status of the P3 items (2026-11-22)

Checked against the code at `2ff4370` (M10). Specs for every open item, the new findings N1–N7 (including **N1, P1: the phone tab bar cuts off "More" at 360 px in Arabic**), the KPI and tab-bar fixes, the install banner, and the A/B split: [`M11-SPEC.md`](M11-SPEC.md).

**2 done · 0 obsolete · 23 open** (P3-21 was done in M10).

- **Done:** P3-01 (dialog footer), P3-03 (focus ring).
- **Partly done** (the rest is open in M11): P3-04 (KDS left), P3-05 (`Skeleton` unused), P3-06 (Sales/Shift left), P3-07 (`MoneyInput` left), P3-09 (Logout variant left), P3-10 (sort default left), P3-13 (sound done; dot and lock label left), P3-18 (grid done; legend and time left), P3-24 (`SyncPill` left), P3-25 (leading and balance left).
- **Open:** P3-02, P3-08, P3-11 (web + API sort), P3-12 (back link; card icons dropped), P3-14, P3-15, P3-16, P3-17, P3-19, P3-20, P3-22, P3-23, P3-26.
- **Superseded rule:** DESIGN-SPEC §2.1's "money tiles one per row below 640" is replaced by M11-SPEC §1 (two equal columns at every phone width).
