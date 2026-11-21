# Feature: device policy and phone back office

Status: approved by the user on 2026-11-21 · Milestone: **M9** · Size: S–M · Web app only (no DB, API, sync or money changes)

## Goal
Make it explicit which parts of Diyaf run on which devices, and make the back office properly usable on a phone.

| Surface | Routes | Phone | Tablet | Desktop |
|---|---|---|---|---|
| Back office | `/login`, `/admin/**`, `/help/**` | ✅ fully usable | ✅ | ✅ |
| POS | `/pin`, `/device-setup`, `/pos/**` (including `/pos/receipt/*`, `/pos/shift/report/*`) | ⛔ blocked | ✅ | ✅ |
| KDS | `/kds` | ⛔ blocked | ✅ | ✅ |

Why: owners and managers check sales and enter expenses from their phones, which is the market norm in KSA. A cashier's grid, cart and pay pad and the kitchen's readable-at-a-distance tickets don't fit a phone, and a cashier selling from a personal phone is a control risk.

## Rules

### Form factor (decided by the device screen, never by user agent; amended 2026-11-21, decision #141)
- **Phone**: the short side of the **device screen**, `min(screen.width, screen.height)`, is **< 600 CSS px**. This matches Android's `sw600dp` tablet threshold. It does not depend on orientation, so a phone in landscape (for example 844 × 390) is still a phone. The browser window is never used to decide "phone", so browser bars, a maximised laptop window (1280 × 720 screen, ~590 px tall window) and the on-screen keyboard can't block anything.
- **Tablet or desktop**: the screen's short side is ≥ 600.
- **Needs more width** (`narrow`): a tablet or desktop whose **window** is < 768 wide: a small tablet held upright, a tablet in split screen, or a desktop/laptop window made narrow. The POS and KDS show "This screen needs more width" (rotate the device or widen the window) instead of the screen. `/pin` and `/device-setup` still render normally.
- The window height plays no role at all.
- The check is live (resize, orientation and screen-orientation changes): making a desktop window narrow shows the "needs more width" screen, and making it wide again restores the screen exactly as it was.
- Where the browser can't report a screen size (tests, server rendering), the gate stays open.
- Known limits (accepted): browser zoom-in on a small laptop can make its screen count as a phone (Ctrl + 0 fixes it); a window on a small secondary monitor follows that monitor; a folded foldable is a phone and an unfolded one a tablet. The gate only hides screens, so none of these can lose data.
- The helper lives in `apps/web/src/lib/device-class.ts`, next to `breakpoints.ts` (the `md` = 768 and `xl` = 1280 breakpoints stay as they are).

### Hard block on phones (POS, PIN, device setup, KDS)
- A branded full-screen message in AR/EN, for example "The POS needs a tablet or a computer". No override.
  - Signed-in owner, admin or manager: an **Open back office** button.
  - Anyone else, or no session: **Sign out** or **Back to sign-in**.
- **The gate only controls rendering.** It never clears the outbox, the open shift, the PIN session, the device binding or the hash chain. The sync engine keeps running. Resizing back shows the same state as before.
- A phone can never register a device (`/device-setup` is blocked), so no phone ever gets a device code.
- `/` on a phone with no device binding lands on the back office sign-in, never on `/pin`.

### Back office on phones (360 CSS px is the minimum supported width)
- **No horizontal scroll of the page or of `#app-content`** at 360 × 740, in Arabic and English, on every `/admin/**` page, `/help` and `/login`.
- Exception (WCAG 2.2 SC 1.4.10 Reflow allows it for data tables): wide accounting or report tables (journal, trial balance, P&L, VAT return, sales reports) may scroll horizontally **inside their own table box**, with the first column sticky. The page itself never scrolls sideways.
- List-style pages use cards on phones (`ListCard`), as Expenses, Items, Staff and Devices already do.
- Forms are single-column on phones. Touch targets are ≥ 44 px. There is no accidental zoom (inputs ≥ 16 px).
- Summary or KPI tiles and amounts must fit: grid children get `min-w-0`, and large amounts either wrap to one tile per row or step down in size on phones.
- **Known bug**: on `/admin/expenses` at phone width, the four summary tiles (`grid-cols-2`, `text-2xl`, non-wrapping `Amount`) are wider than half the screen and cause horizontal scroll. The Dashboard and Reports pages are suspected to have the same pattern.

## User stories
1. As an **owner**, I open Diyaf on my phone and can read the dashboard and reports, add an expense and edit a menu item without anything scrolling sideways.
2. As a **manager**, if I open the POS or KDS on my phone by mistake, I see a clear message and a button to the back office.
3. As a **cashier**, my tablet in landscape and the shop laptop work exactly as before. If I turn a small tablet to portrait or make the window too narrow, I'm asked for more width. Nothing I rang up is lost.
4. As a **kitchen** user, the KDS opens on the kitchen tablet or screen and never on a phone.

## Acceptance criteria
1. At 360 × 740 and 390 × 844, in AR and EN, every back office route has `scrollWidth <= clientWidth` for both `document.documentElement` and `#app-content` (automated Playwright check). Table boxes may overflow internally.
2. Emulating the device screen and the window separately (ARCHITECTURE §17.7): `/pos`, `/pin`, `/device-setup` and `/kds` on a phone screen of 390 × 844 **and** 844 × 390 show the block screen. They work as before on a 800 × 1280 tablet screen, on a 1280 × 720 laptop screen with a 1280 × 590 window, and on a 1280 × 800 tablet screen with a 1280 × 560 window. On a 700 × 1000 tablet screen, the POS and KDS show the "needs more width" screen, and `/pin` and `/device-setup` render normally.
3. On a 1920 × 1080 desktop screen, resizing the window from 1280 → 500 → 1280 wide shows screen → "needs more width" → screen with no reload, and the cart, open shift and pending outbox are unchanged. Changing only the window height (keyboard, browser bars) never shows a gate.
4. The buttons on the block screen depend on the role (back office for owner, admin and manager; sign-out otherwise). The "needs more width" screen has no buttons. All strings come from i18n with AR and EN parity, and the layout uses logical CSS only.
5. Unit tests cover the form-factor helper (screen short side × window width combinations; a missing or 0 × 0 screen → the gate stays open).
6. The existing tablet acceptance (DESIGN-SPEC §2, the 1280 × 720 POS budget, the 800 × 1280 portrait POS) still passes. `npm run ci` and `npm run e2e` pass.
7. **Visual sign-off is done by the user** at the M9 checkpoint from a what-to-look-at list. There is no agent screenshot sign-off.

## Out of scope
- A waiter or order-taking mode on phones (the POS stays tablet-only).
- Native apps, any role or permission change, and any DB, API, sync or accounting change.
- P3 items in `docs/ux/AUDIT.md` that aren't about phone layout.

## Decisions (user, 2026-11-21)
- POS, PIN, device setup and KDS are **hard-blocked** on phones with no override.
- The back office is **fully usable** on phones (not read-only), with 360 px as the minimum width.
- Phone vs tablet is decided by the **short side < 600 px** (~~viewport only~~). Small tablets in portrait (width < 768) get a rotate hint. **Amended 2026-11-21 (decision #141):** the short side is the **device screen's**, not the window's; any non-phone window < 768 wide (portrait tablet, split screen, narrow desktop window) gets one "needs more width" screen.
- Visual verification is the user's own, from now on, for every milestone and task.
- This work is the new milestone **M9**.
