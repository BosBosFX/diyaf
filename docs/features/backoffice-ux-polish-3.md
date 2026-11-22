# Feature: back-office UX polish 3

Status: approved by the user on 2026-11-22 · Milestone: **M15** · Size: M · Web app only (no DB, API, sync, money or accounting changes)

## Goal
Make the back office feel finished and trustworthy for the client demo. The input was a UX review of the Business settings page (`/admin/settings`), done by two `ux-designer` reviews (visual design and usability) on 2026-11-22 and used as a sample of the whole back office. Most findings sit in the shell and shared form components, so the fixes apply to every back-office page, not only Settings.

## User stories
- As an owner, I never lose edits by clicking another menu item by mistake.
- As an owner, I can tell at a glance whether my changes are saved, and I can throw them away.
- As an owner, I see errors only after I finish a field or press Save, and I am taken to the first one.
- As an owner, I can type or paste my VAT/CR number in Arabic digits or with spaces and it is accepted.
- As an owner, I see how my logo and receipt footer will look on a printed receipt before I save.
- As an owner, I find pages faster in a grouped sidebar with icons that mean what they say.
- As any back-office user, the header is calm: one logo, and my name, language, install and logout in one menu.

## Scope and acceptance criteria

### A. Shell (all back-office pages)
1. **Save bar alignment** (P1; regression of AUDIT P2-17). The sticky action bar spans the full content area (edge to edge of the scroll area, not the `max-w-6xl` box). Its inner row has the same max width and start edge as the page's form, so Save lines up with the card's end edge at 1024, 1280, 1440 and 1620 px, in AR and EN.
2. **One brand lockup** (P2). The header shows one lockup (symbol + wordmark) in a cell as wide as the sidebar and aligned with it. The separate brand row at the top of the sidebar is removed. The collapsed sidebar shows the symbol only.
3. **User menu** (enhancement). The header keeps the branch switcher and moves name + role, language toggle, Install app and Log out into one user menu (an initials avatar button). All header controls share one button style. Everything stays reachable at 360 px wide. The "Install app" menu item rules from M11 still apply (shown only when not installed).
4. **Sidebar groups and icons** (P3 + enhancement). Items are grouped under small labels: Overview (Dashboard, Reports), Finance (Expenses, Opening balances), Menu (Menu, Modifiers), Operations (Stations, Tables, Staff, Devices, Branches). Settings and Help are pinned at the bottom. In a collapsed sidebar the labels become dividers. Each item has its own fitting icon: Opening balances no longer reuses the Reports icon, Stations is no longer a padlock, Modifiers is no longer a plus. The phone bottom tab bar keeps its M11 behaviour; its "more" list follows the same groups if it lists these items.
5. **Start-aligned form pages** (P2, user decision). Form pages (Settings, item/branch/staff forms…) start at the same edge as list pages (right in AR, left in EN), keeping a readable max width. Switching between list and form pages no longer moves the content's start edge.
6. **Tenant-wide pages note** (P3). On pages whose data applies to all branches (Business settings), a short subtitle reads «تنطبق على كل الفروع» / "Applies to all branches". The header branch switcher stays.
7. **Loading skeletons** (enhancement). Back-office form and list pages show a skeleton shaped like the content while loading, instead of the generic spinner.

### B. Shared form kit (all back-office forms)
8. **Unsaved-changes guard** (P1). A dirty form asks «لديك تغييرات غير محفوظة. هل تريد المغادرة؟» / "You have unsaved changes. Leave without saving?" (Leave / Stay) on in-app navigation (sidebar, tab bar, back button), and the browser's native prompt on reload or tab close. No prompt after a successful save, after Discard, or on logout or session expiry. One shared hook (`useUnsavedGuard`), used by every back-office form.
9. **Save states and Discard** (P1). When the form is clean, the bar reads «كل التغييرات محفوظة» / "All changes saved" next to a disabled Save. When dirty, it shows the dirty hint, an outline «تجاهل» / "Discard" button (resets to the last saved values, no confirmation) and an enabled Save. Busy, toast, error and Retry/Reload behaviour from M6 stays.
10. **Disabled button style** (P1; amends DESIGN-SPEC §5.1). A disabled primary button uses a solid neutral style (for example `bg-line text-ink-soft`) instead of 50% opacity, so it doesn't look broken.
11. **Validation timing** (P2; DESIGN-SPEC §5.3, never built). Field errors appear on blur or on Save, never while typing. Once shown, an error clears live as soon as the value becomes valid. On Save with errors, focus moves to the first invalid field and it scrolls into view.
12. **Arabic-Indic digits and pasted spaces** (P2; DESIGN-SPEC §4, never built). Numeric inputs (VAT, CR, phone, percentages, money) accept ٠–٩ and ۰–۹ and convert them to 0–9. Spaces and dashes in VAT/CR are stripped. The length limit applies after normalisation, so pasting "300 000 000 000 003" gives a valid 15-digit VAT number. Values reach the API already normalised.
13. **Input border contrast** (P2). Input, select and textarea borders reach at least 3:1 against white (new token, for example `--color-line-strong`). Card borders and dividers keep the soft `line` colour.
14. **Logo upload** (P2 + P3). The preview shows the whole logo (`object-contain` on white), never cropped. With no logo, the empty state is one dashed Sand drop zone: click or drag-and-drop anywhere in it, with the hint "JPEG, PNG or WebP, up to 2 MB, transparent PNG prints best". Change/Remove and the inline error stay as they are. A note says the logo is saved when Save is pressed.
15. **Input suffixes and counters** (P3). Percentage fields show "%" inside the field (like `MoneyInput`'s currency), not in the label, and are sized to their content. Text areas with a limit show a live counter (for example 0/300).

### C. Business settings page
16. **Sections** (P2). The single card is split into four cards, each with a title, a one-line description and a 20 px icon on a Sand-soft circle: Identity (names AR/EN, logo), Tax registration (VAT, CR), Receipt (footers AR/EN), Cashier rules (discount approval threshold). One page-level Save covers all four.
17. **Receipt footers** (P3). Two rows tall, with a 0/300 counter (or the existing server limit, whichever is smaller) and the hint «يُطبع أسفل الإيصال» / "Printed at the bottom of the receipt".
18. **Title and menu label match** (P3). The page title and the sidebar item use the same words in AR and EN.
19. **Live receipt preview** (enhancement). At ≥ 1280 px, an 80 mm receipt preview sits beside the form and updates as the user types (names, logo, VAT, CR, footers, the current branch's address). It renders the real `Receipt80mm` component with a fixed sample order. It is labelled «معاينة» / "Preview" and clearly isn't a real invoice. Below 1280 px, a "Preview receipt" button opens it in a sheet or dialog.

### D. Roll-out
20. Every other back-office form (menu item, category, modifier group, station, table, staff, device, branch, expense, opening balances) uses items 8–15 where they apply. No page keeps its own copy of the save bar, validation timing or digit handling.

## Out of scope
- Per-section save and autosave (beyond the PRD, declined 2026-11-22).
- POS, KDS, PIN, platform console and printed-receipt layout changes. The preview reuses the print component unchanged.
- Any API, schema, sync or accounting change.

## Decisions (user, 2026-11-22)
- Fix all P1–P3 findings, plus: user menu + sidebar groups, live receipt preview, section icons + skeletons.
- Form pages are start-aligned, not centred.
- The work becomes its own milestone, M15, run next.
- Chosen by the master within the approved scope:
  - The clean state reads "All changes saved" (not "No changes").
  - The branch switcher stays in the header, and tenant-wide pages show an "applies to all branches" note instead of hiding it.
  - Discard needs no confirmation.
  - M15.0 confirms the exact tokens, icons and sizes.

## Source findings
Merged from the two M15 pre-reviews (visual + usability). Regressions or never-built spec items: AUDIT P2-17 (save bar), DESIGN-SPEC §5.1 (disabled style, amended), §5.3 (validation timing) and §4 (Arabic-Indic digits). Everything else is new. Already fixed and unchanged: AUDIT P3-07 and P3-09.
