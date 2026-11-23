# Diyaf MVP: Roadmap

Status: `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked
Owner = the worker agent the master routes the task to. `→` marks a dependency.
The master stops for user approval at the end of every milestone.

## M0: Foundation
- [x] M0.1 Final data model (Drizzle schema), API conventions, folder layout, sync contract → fill the TBDs in ARCHITECTURE.md — `architect`
- [x] M0.2 Monorepo scaffold (npm workspaces, TS configs, ESLint/Prettier, Vitest), docker-compose (postgres, api, web), `.env.example`, Commands section in CLAUDE.md — `devops`
- [x] M0.3 API skeleton: Fastify, Drizzle migrations from M0.1, tenancy middleware, auth (admin login, device registration, PIN login), seed script (demo tenant/branch/admin) → M0.1, M0.2 — `backend-dev`
- [x] M0.4 Web shell: Vite React PWA, Tailwind brand tokens, Tajawal, i18n AR/EN with RTL switching, layout, login screens, brand assets in `public/` → M0.2 — `frontend-dev`
- [x] M0.5 `packages/shared`: money (halalas), VAT-inclusive split, rounding, UUIDv7, with tests — `accounting-zatca-specialist`
- [x] M0.6 Tests: API auth/tenancy isolation tests, CI script — `qa-tester`
- [x] M0.7 Review — `reviewer`

### Carried over from M0 (approved and committed 2026-11-19, `ff9acd2`)
- ~~M1: switch `apps/web/src/lib/types.ts` to the zod schemas in `@diyaf/shared` (frontend-dev).~~ (done in M1)
- ~~M1.3: replace the throwaway `apps/web/src/db/meta.ts` with the real Dexie schema, keeping the `deviceToken` meta key (offline-sync-engineer).~~ (done in M1)
- ~~M1+: render amounts inside `<bdi dir="ltr">` (decision #29).~~ (done in M1: `Amount` component; POS screens must reuse it)
- M1+: parallel coding workers can now use `isolation: "worktree"` (the repo has commits).
- M4.1: the seed doesn't insert the chart of accounts yet.
- M5.2: in the docker dev stack `TRUST_PROXY=false`, so all users behind the Vite proxy share one login rate-limit bucket. Set it correctly behind Caddy.
- M5: the web bundle is about 750 kB, so code-split it. Cross-tab refresh (navigator.locks) has unit tests only; check it in real tabs.
- M5.3: the dev DB has revoked test devices P01 and P02. Codes are never reused, so the first demo tablet is P03 until reset-demo-data runs.
- ~~Minor: login rejects an email with surrounding spaces (400), because zod validates before trimming.~~ (done in M1)

## M1: Menu and back office
Decisions (user, 2026-11-19): demo menu = Saudi family restaurant; images = free-license stock photos (Unsplash/Pexels, credited).
Carry-overs found during M1:
- M2.3: re-registration is now blocked while any outbox/DEV row exists (done in M1.5). Once M2 adds a synced flag, relax it to unsynced rows only, and design recovery for a revoked device that still holds unsynced sales (offline-sync-engineer).
- M2.3: an offline PIN session has no access token until background `/auth/pin-login` succeeds; online-only actions (KDS bump) must retry it.
- M2+: the pull is strictly zod-validated, so a new server enum value rejects the whole pull; deploy web before api when adding enum values, or loosen enums in pull DTOs.
- M5.1: menu category filter chips are clipped at the edge (e.g. "وجبا…"); add a scroll fade or wrap (frontend-dev).
- M5.2/M5.3: relative `UPLOAD_DIR` resolves against the process cwd, so seed and api disagree when started from different dirs (e2e sets it explicitly); resolve it against the repo root or require an absolute path (devops).
- Minor: a no-op re-seed still bumps `tenants.sync_seq` (harmless; devices do an empty pull).
- M5.2: PWA install prompt (demo step 6) is not covered by e2e; check manually on the tablet.
- M1.5 review fixes applied: bindDevice refuses while unsynced data exists (UNSYNCED_DATA), seed lookups tenant-scoped, seed images content-hashed, unique-violation `field` no longer leaks index names, staff branch rules use the token branch.
- M5: the orange-juice seed photo is a dark scene; swap it if a better free photo turns up.
- [x] M1.0 Contracts: zod DTOs/inputs in `packages/shared/src/schemas` (settings, catalog, floor, staff, uploads, sync pull), ARCHITECTURE §3.3 — `architect`
- [x] M1.1 Catalog API: categories, items, modifier groups, tables/areas, staff, devices, settings (CRUD, tenant-scoped) — `backend-dev`
- [x] M1.2 Back office screens for the above, image upload, VAT/CR number validation — `frontend-dev`
- [x] M1.3a `GET /sync/pull` endpoint — `backend-dev`
- [x] M1.3b Dexie schema + pull client for reference data, app-shell precache — `offline-sync-engineer`
- [x] M1.4r Find free-license food photos for the demo menu — `researcher`
- [x] M1.4 Demo seed: realistic Saudi restaurant menu (AR/EN, images, modifiers) — `backend-dev`
- [x] M1.5 Tests + review — `qa-tester`, `reviewer`

## M2: Cashier POS (offline-first)
Decisions (user, 2026-11-19): delivery needs name + Saudi mobile; cancelling a sent order needs a manager PIN; demo tablet = Android (Chrome PWA); revoked-device recovery deferred, with warnings (admin sees pendingOps, tablet shows stuck count). "open shift" (opening float, offline, `shift.open` sync) is pulled into M2; cash in/out, close and X/Z stay in M3.3. POS layout = category rail (start) + item grid + cart panel (end), 10-11" landscape tablet. Demo hardware = tablet + real 80mm thermal printer (browser print, tune @page 80mm).
Carry-overs found during M2:
- Rounding (by design): order VAT = Σ rounded line VAT; it can exceed VAT-on-total by ≤ ⌊n/2⌋ halalas (ten 0.04 lines → 0.10 vs 0.05). Phase 2: verify against ZATCA XML per-category VAT tolerance rules before switching hash_scheme (accounting-zatca-specialist).
- TLV QR values are capped at 255 UTF-8 bytes (≈127 Arabic letters) per ZATCA Security Features v1.2 §4.1; the seller name must stay under it (settings validation could enforce it).
- ~~M3: `shift.close` and `cash_movement.create` are currently rejected as `UNKNOWN_OP` by `/sync/push`; implement them in M3.3.~~ (done in M3)
- POS polish (M5.1): POS item tiles without an image show a blank box (use the admin placeholder icon); cart shows only 2-3 lines at 800px height; toasts keep the language they were created in; `/pos/orders` has no Paid/Closed tabs (refunds live on /pos/sales); editing a line's modifiers = remove and re-add; no "device never reported" revoke warning.
- e2e fragility: `POST /auth/login` is limited to 10/min/IP and the e2e suite uses ~8; helpers reuse UI-login tokens. Add an e2e-only `LOGIN_RATE_LIMIT` env (or a test bypass) before adding more UI-login specs (devops/qa-tester).
- Minor: add a shared currency label to `RECEIPT_LABELS` instead of deriving it in Receipt80mm (accounting-zatca-specialist).
- M4.2: posting is a no-op hook today (`services/posting.ts`); M4 must backfill journal entries for invoices synced in M2/M3 (§5.4.11).
- M2.8 review fixes applied: transient vs deterministic op errors (#77/#78), fiscal ops accept with warnings on role/branch changes (#80/#81), invoice-number check + server hash recompute (#82), revoke warnings for never-reported/stale devices, push lease renewal, translated sync error reasons.
- [x] M2.0 Contracts: order/line/payment/invoice/shift DTOs, push schemas (§5.3), `/orders/open` + admin order/invoice lists, json-v1 hash payload, typed stubs for `shared/order` + `shared/zatca`, POS routes and Dexie sales repo signatures — `architect`
- [x] M2.1 ZATCA module: TLV QR, invoice hash/PIH chain, per-device counter, with tests — `accounting-zatca-specialist`
- [x] M2.2 Order/cart domain: lines, modifiers, discounts, totals, VAT, in shared with tests — `accounting-zatca-specialist`
- [x] M2.3a `/sync/push` (idempotent) + handlers, chain check, `/orders/open`, admin order/invoice lists — `backend-dev`
- [x] M2.3b Outbox + push client, atomic sale/shift repos, sync status UI hook, background retry — `offline-sync-engineer`
- [x] M2.4 POS screens: open shift, category/item grid, modifier sheet, cart, order types, tables grid, hold/resume, discounts with manager PIN → M2.2 — `frontend-dev`
- [x] M2.5 Payments (cash/card/split, change), invoice creation, 80mm bilingual receipt with QR, print → M2.1 — `frontend-dev`
- [x] M2.6 Refund/credit note flow — `frontend-dev` + `backend-dev`
- [x] M2.7 E2E: online order, offline orders then sync, QR decode check — `qa-tester`
- [x] M2.8 Review — `reviewer`

## M3: Kitchen display and shifts
Decisions (user, 2026-11-19): shift close uses a **blind count** (expected cash and variance shown only after the count is entered); **manager PIN** for every cash-out and for a close with variance ≠ 0 (cash-in and a balanced close need none); KDS has **3 columns New / Preparing / Ready**, Ready tickets auto-clear after ~5 min or when the order is paid, plus a Recall button; the POS gets kitchen status **live via SSE** when online (Ready badges on orders/tables + toast), resyncing on reconnect. After M3.0: X report needs a manager PIN; cash-out is capped at expected drawer cash; items with no station show on every KDS (decisions #84–#93).
Carry-overs found during M3:
- Audit: a recount approved at final variance 0 is verified on the device but not stored (`closeApprovedBy` is allowed only when variance ≠ 0 by the zod schema + DB CHECK; decision #95). Relax the CHECK and the payload schema if the client wants it recorded (architect + backend-dev).
- M4.2: the posting hook still has no entries for `cash_in`/`cash_out`/`shift_variance`; M4 posts and backfills them like sales/refunds.
- Untested server paths: the SSE 20 s ping, the 5-min revoke check, and the `raw.destroyed` guard when a client aborts during stream auth (backend-dev/qa-tester).
- An approver signed in on the POS opens the X report without re-entering a PIN (decision #90); cashiers always get the PIN gate. The X-report gate is screen-only (`getShiftReport` takes no approver).
- SSE backpressure: a client with >1 MB unsent is dropped and reconnects to a fresh snapshot.
- M3.4 review fixes applied: recount PIN can't be bypassed by leaving/reloading (reveal persisted, #95); `/kds` works on a POS device (`?view=kds`, #94); stream close-listener leak; Recall keeps tickets paid long after ready; USER_INACTIVE warnings on close/cash ops; no ghost ticket after bump vs removal race; e2e login-throttle timeouts.
- [x] M3.0 Contracts: KDS ticket DTO, SSE event payloads, status API rules, POS kitchen feed, ShiftReport (X/Z) shape + shared stubs, close/cash-movement rules, `GET /shifts` shapes, Dexie shift repo + KDS/SSE hook signatures, routes — `architect`
- [x] M3.1 SSE ticket stream per branch/station, status updates API, `shift.close` + `cash_movement.create` push handlers, `GET /shifts` — `backend-dev`
- [x] M3.2 KDS screen: tickets, timers, bump, station filter — `frontend-dev`
- [x] M3.3a Shift report math (expected cash, X/Z) + KDS ticket helpers (`shared/kds/tickets.ts`) in shared, with tests — `accounting-zatca-specialist`
- [x] M3.3b Shifts offline: Dexie close/cash repos, report hooks, fetch-SSE client, POS kitchen feed — `offline-sync-engineer`
- [x] M3.3c Shift screens: cash in/out, close (blind count), X/Z print — `frontend-dev`
- [x] M3.4 Tests + review — `qa-tester`, `reviewer`

## M4: Accounting and reports
Decisions (user, 2026-11-19): the expense form takes the **receipt total** with an "includes 15% VAT" toggle (input VAT is extracted from the total); reports export as **A4 print + CSV** (no new dependencies); owner/admin reports and dashboard cover **all branches combined with a branch filter**, and a manager is locked to their own branch. After M4.0: two cash accounts (POS drawer `cash_on_hand` + main cash box `petty_cash`) with float/handover postings on shift open/close; card sales go to `card_clearing` (bank settlement post-MVP); managers see the dashboard, sales reports, VAT return and expenses, while journal, trial balance and P&L are owner/admin only; the demo seed adds six current-month expenses.
Carry-overs found during M4:
- Expense `vatIncluded` is derived from `vat_amount > 0`, so a VAT-inclusive receipt of 7 halalas or less shows as "no VAT". Needs a stored `vat_included` column (architect + backend-dev; decision #113).
- Card settlements (`card_clearing` → `bank`, net of acquirer fees) are not posted yet, so card receivable grows until a settlement entry exists (post-MVP, decision #99).
- Untested: multi-page journal in the UI, English-language CSV, dashboard 30 s polling, card/mixed payments and credit notes in e2e (covered by API tests).
- An opening-balance entry may carry the same account on both sides as two lines (seed-only, harmless; reviewer).
- M4 review fixes applied: query cache cleared on every user change (stale cross-user report data); trial balance/P&L survive soft-deleted accounts; `POST /expenses` idempotent on id (replay → 200, conflict → 409, race-safe).
- [x] M4.0 Contracts: report/expense/dashboard DTOs + zod, posting event inputs, CoA system keys, shared stubs, ownership split, decision log — `architect`
- [x] M4.1 Chart of accounts seed + posting rules for all events, with balance tests — `accounting-zatca-specialist`
- [x] M4.2 Server posting on sync, expenses API, report queries (sales, VAT, journal, TB, P&L) → M4.1 — `backend-dev`
- [x] M4.3 Reports and dashboard screens, expense form, print/export — `frontend-dev`
- [x] M4.4 Tests (TB always balances, VAT report = sum of invoices) + review — `qa-tester`, `reviewer`
- [x] M4.5 Opening balances for the cash box (10,000) and bank (50,000) in the seed (§13.4, #112) — `accounting-zatca-specialist` (rule) → `backend-dev` (migration, seed) + `frontend-dev` (i18n key)

## M5: Demo polish
Decisions (user, 2026-11-20): the client demo runs **from Railway** (M6.1 merged into M5 as its last step; Railway-provided `*.up.railway.app` domain, no custom domain; EU West region; the user runs `railway login` when needed). This supersedes the earlier LAN plan (Caddy + mkcert, then USB/adb): no LAN TLS, no mkcert. Printer = **Bluetooth**, so the offline step = tablet Wi-Fi off (guide also documents "unplug the router uplink" for Wi-Fi printers). "Server unreachable" must count as offline, not only `navigator.onLine`. "Reset this device" is blocked while a shift is open; Railway setup is a checked-in runbook (`docs/RAILWAY.md`), not `railway.json` (deprecated 2026-12-01); on Railway the seed refuses default owner/manager passwords and the guide never prints them; fix **all** carried POS polish (item placeholder, chip fade, taller cart, toasts follow the language, `/pos/orders` Paid/Closed tabs, edit a line's modifiers in place, brighter juice photo); demo reset = `npm run demo:reset` (wipe + reseed) **plus an admin-gated "Reset this device" button** on the POS, allowed only when nothing is unsynced.
- [x] M5.0 Contracts §14: prod topology, env, demo reset + device reset, polish contracts, ownership split — `architect`
- [x] M5.1a Demo script (PRD steps 1–6) as one e2e spec on the prod build, with screenshots and a gap list — `qa-tester`
- [x] M5.1b POS polish + bundle code-split + device-reset UI → M5.0 — `frontend-dev`
- [x] M5.1c Device reset (Dexie wipe, unsynced guard) → M5.0 — `offline-sync-engineer`
- [x] M5.1d Brighter free-license orange-juice photo — `researcher` → seed swap
- [x] M5.1e Fix the gaps found by M5.1a — owners
- [x] M5.0b Amend §14 for Railway (topology, env, offline = server unreachable) — `architect`
- [x] M5.2 Production images (Caddy web, built api), local `docker-compose.prod.yml` on http://localhost:8080 for rehearsal, Railway config files, Lighthouse PWA check — `devops`
- [x] M5.3 Demo guide (AR/EN) and reset-demo-data command — `devops`
- [x] M5.4 Tests + review on the local prod stack — `qa-tester`, `reviewer`
- [x] M5.5 Deploy to Railway (Postgres, api, web, volume, env), run the demo spec against the live URL (8/8 on the generated domain, 2026-11-20; public domain renamed by the user to https://diyaf.up.railway.app), reset clean — `devops` + user (login)
  - User, manual: set healthcheck paths in the dashboard (api `/api/v1/health` 120 s, web `/`); install the PWA on the Android tablet and test the Bluetooth printer (docs/DEMO.*.md).
  - `railway ssh` must run as `SSH_AUTH_SOCK= railway ssh -i ~/.ssh/id_ed25519_diyaf …`: the ssh agent also holds keys of another Railway account.
  - Shared login bucket on Railway (TRUST_PROXY=false, 30/min, #126): keep the URL private until per-client limiting is added.

## M6: UX polish
Decisions (user, 2026-11-20): new `ux-designer` agent audits real screens (no code); `frontend-dev` implements; polish and design gaps only, anything beyond the PRD goes to the user first.
- [x] M6.0 Screenshot set of every screen and state (AR + EN, 1280×800 POS/KDS, 1440×900 back office, receipt, Z report) on the local prod stack — `qa-tester`
- [x] M6.1 UX audit: ranked gap list (`docs/ux/AUDIT.md`) + design spec (`docs/ux/DESIGN-SPEC.md`) → M6.0 — `ux-designer`
- [x] M6.2 User review of the P1/P2 list and any out-of-scope proposals — master + user
  - Decisions (user, 2026-11-20): fix **P1 + P2** (32 findings; P3 stays listed in docs/ux/AUDIT.md for later). Arabic amounts read **`25.00 ر.س`** (number first). Time is **12-hour with ص/م** (AM/PM in English) everywhere: POS, KDS, receipts and reports. Approved extras beyond the PRD: **X1** PIN session survives a page reload; **X5** seed a few weeks of past sales so the dashboard trend and P&L look real; **X6** one-tap "card, full amount"; **X4** preset discount reasons; **X2** KDS "served" button; **X3** the new Saudi Riyal sign (U+20C1) instead of "ر.س": follow SAMA's guideline, so the sign goes to the left of the number with a space in AR and EN; the fallback text label stays number first. It ships as a self-hosted subset of the OFL "Saudi Riyal Font" (`unicode-range: U+20C1`) with a "ر.س" fallback. CSV and exports keep plain numbers.
  - Confirmed after M6.2a (user, 2026-11-20): X1 also gets a **15-min idle auto-lock** of a running POS screen (open orders are kept); **no seconds** in any displayed time, receipt included; the seed-only history device `H01` stays visible as revoked with a **"demo history"** label; the six preset discount reasons are approved.
- [x] M6.2a Contracts for X1–X6, money/time display rules, and the M6.3 ownership split (from AUDIT §5 groups A–E) — `architect` (+ `researcher` for Riyal-sign font/print support)
- [x] M6.3a Group A: shared tokens, components and i18n copy (lands first) → M6.2a — `frontend-dev`
- [x] M6.3b Server/shared parts of the extras (KDS served status, seeded history, discount reasons, receipt labels) → M6.2a — `backend-dev`, `accounting-zatca-specialist`, `offline-sync-engineer` as assigned
- [x] M6.3c Groups B–E in parallel: POS + shifts, KDS, back office + reports, auth + receipt + printouts → M6.3a — `frontend-dev` ×N
- [x] M6.4 Re-shoot + design sign-off, e2e regression, review → M6.3 — `qa-tester`, `ux-designer`, `reviewer`
  - Done so far (2026-11-20): design sign-off 29/32 fixed + 3 partly, 6 new P2 regressions, all fixed in a fix round together with the review findings (1 major: card full amount now fills only the remaining amount); CI 1987 tests green.
  - Decisions (user, 2026-11-20, raised at M6.4): (1) add an **app shell** inside M6: the page itself never scrolls; header and sidebar stay fixed; only the content area scrolls. (2) **Responsive for every device incl. phones**, feeling **native on mobile**. (3) **Collapsible/expandable sidebar**. (4) **Skip the designer's final check**; QA's re-shoot plus the master's visual check replace it.
  - Confirmed after M6.4a (user, 2026-11-20): bottom tab bars on phones (not a drawer); manifest orientation `any` (lock rotation on the demo tablet); the demo tablet at 1280 px gets the desktop layout (sidebar expanded by default, collapsible); phone landscape is best effort, not in the QA set.
- [x] M6.4a Layout contract: app shell, breakpoints, collapsible sidebar, mobile-native patterns, print reset, ownership — `architect`
- [x] M6.4b App shell + responsive implementation (group A shell first, then D, B1, B2, C, E) → M6.4a — `frontend-dev`
- [x] M6.4c (stopped at the user's request on 2026-11-21, before finishing; the layout spec exists but its last full e2e run didn't complete; check the layout by eye after deploy) Layout spec (DOM measurements at 1440/1280/1024/768/390), print checks, full e2e, demo-remote → M6.4b — `qa-tester`. User decision (2026-11-20): **no screenshots**; the user verifies the look by eye; the full screenshot set is shot once in M7.4 for the guide.
- [x] M6.4d Focused review of the app shell (print, scroll traps, a11y) — `reviewer`
- [ ] ~~M6.5 Redeploy~~ merged into M7.5 (user, 2026-11-21: one deploy after M7) — `devops`

## M7: User guide (end users, non-technical)
Decisions (user, 2026-11-20): new `docs-writer` agent; Arabic first + English edition; Markdown source in `docs/guide/{ar,en}` **plus an in-app Help page** (new scope, approved); accounting chapters reviewed by `accounting-zatca-specialist`. Business chapters can start alongside M6; screenshots are taken after M6.3 so they show the final UI.
  - Decisions (user, 2026-11-21): **text-only guide** in this session (screenshot placeholders; images later); one Railway deploy at the end of M7 covering M6 + M7.
- [x] M7.0 Contract: guide outline (chapters by role + business logic + glossary/FAQ), how the in-app Help renders the Markdown (bundled, offline, AR/EN, role-filtered?, no heavy new deps), route + entry points — `architect` with `docs-writer`
- [x] M7.1 Write the guide AR + EN (cashier, kitchen, manager, owner, accounting explained, ZATCA, offline, glossary, FAQ) → M7.0 — `docs-writer`
- [x] M7.2 Accounting accuracy review of the business chapters vs the posting rules → M7.1 — `accounting-zatca-specialist`
- [x] M7.3 In-app Help page → M7.0 — `frontend-dev`
- [ ] M7.4 (deferred: later session) Guide screenshots (final UI) → M6.3, M7.1 — `qa-tester`
- [x] M7.5 Review (done: no critical issues; fixes applied) + (accuracy, parity AR/EN, Help works offline) + one redeploy for M6 + M7 — `reviewer`, `devops`

## M8: Cloud (later, on request)
- [ ] ~~M6.1 Railway deploy~~ (moved into M5.5); M8 = custom domain, backups, monitoring later — `devops`

## M9: Device policy and phone back office
Spec: `docs/features/device-policy-phone-backoffice.md`. Decisions (user, 2026-11-21): POS, PIN, device setup and KDS are **hard-blocked on phones** (viewport short side < 600 px, no override; small tablets in portrait, width < 768, get a rotate hint); the back office is **fully usable on phones** (360 px minimum, no sideways page scroll; wide accounting tables scroll inside their box with a sticky first column); **visual verification is done by the user** at the checkpoint (no agent screenshot sign-off).
- [x] M9.0 Contract: log the device-policy decision in ARCHITECTURE.md (form-factor rule, gated routes, gate never touches outbox/shift/binding, `/` routing on phones) and add a phone section to `docs/ux/DESIGN-SPEC.md` §2 (360 px rules: cards, single-column forms, min-w-0 tiles, table-box scroll). Decision #139 is logged; this task also names the new form factor so it isn't confused with `breakpoints.ts`'s width-based `phone` (< 768), and says what happens to the now-unreachable phone POS/KDS layouts from #137 (§15.8.8/§15.8.9): keep or remove — `architect`
- [x] M9.1 Device gate: form-factor helper next to `lib/breakpoints.ts`, gate on `/pin`, `/device-setup`, `/pos/**`, `/kds`; block screen (role-aware actions) + "narrow" screen (amended by #141 after review: phone = device screen short side < 600, narrow = window < 768 wide), AR/EN i18n, live on resize → M9.0 — `frontend-dev`
- [x] M9.2 Phone pass over every back office page at 360/390 px (Expenses summary tiles first, then Dashboard and Reports, then menu, modifiers, stations, tables, staff, devices, settings, help, login) → M9.0 — `frontend-dev`
- [x] M9.3 Tests: Playwright no-horizontal-overflow check on every back office route at 360×740 and 390×844 in AR + EN; gate matrix (390×844, 844×390, 700×1000, 800×1280, 1280×720, desktop resize keeps cart, shift and outbox); unit tests for the form-factor helper; also convert the phone POS/KDS cases of `e2e/m6-layout.spec.ts` to expect the block screen (ARCHITECTURE §17.7) → M9.1, M9.2 — `qa-tester`
- [x] M9.4 User guide: "supported devices" note (AR/EN) → M9.0 — `docs-writer`
- [x] M9.5 Review of the full diff (no regressions on the tablet POS budget, gate never mutates state) → M9.3 — `reviewer`
- [x] M9.6 Checkpoint: the user verifies visually from a what-to-look-at list (phone 360/390 AR+EN, tablet landscape/portrait, desktop resize)

## M10: Pre-demo fixes
Decisions (user, 2026-11-22): bundle UX audit P3-21 with the three M9 follow-ups into one small milestone before the hardware rehearsal.
- [x] M10.1 Receipt labels (P3-21): a credit note shows its own number as «رقم الإشعار / Credit note No.» (new `creditNoteNumber` label); dine-in reads «في المطعم» on receipts, matching the UI — `accounting-zatca-specialist`
- [x] M10.2 Receipt uses `creditNoteNumber` for credit notes; Dialog returns focus to its opener after the device gate unblocks (M9 review minor); staff form says «لوحة الإدارة» for the back office (`staff.loginRequired/loginOptional`) — `frontend-dev`
- [x] M10.3 Guide: FAQ entry for laptops at 200% scaling or a zoomed browser that look like a phone (AR/EN); update guide text that quotes «محلي» or the credit-note number label — `docs-writer`
- [x] M10.4 Review of the M10 diff → M10.1–M10.3 — `reviewer`

## M11: UX polish 2 and install prompt
Decisions (user, 2026-11-22): fix the phone dashboard KPI cards (aligned, equal width) and the phone bottom tab bar (larger icons, better spacing above the active item); do the remaining UX audit P3 items (docs/ux/AUDIT.md; P3-21 done in M10); add an **install prompt**: a dismissible banner + a permanent "Install app" menu item, in the back office on phones and tablets and on the POS PIN screen on tablets, shown only when not installed, returning **14 days** after dismissal, with **Share → Add to Home Screen steps on iOS**. Visual sign-off by the user.
  - Decisions (user, 2026-11-22, after M11.0): Menu tab label «القائمة» (page title unchanged); desktop browsers get the "Install app" menu item only (no banner); the banner also shows on /login on phones and tablets; P3-11 date sort included now (API change). Accepted by master: tab bar grows to 81 px; the /pin banner floats in a free corner, clear of the staff grid.
- [x] M11.0a UX: screenshots of the phone bottom tab bar and dashboard KPIs; P3 status check against the current code; spec for each open item, split by file area — `ux-designer`
- [x] M11.0b Contract: install prompt (installed detection, `beforeinstallprompt` capture, iOS steps, dismissal memory, placement, i18n, file ownership) + decision log — `architect`
- [x] M11.1 Back office + shared UI: KPI grid, bottom tab bar, back-office P3 items, install banner + menu item → M11.0a, M11.0b — `frontend-dev`
- [x] M11.2 POS/KDS/auth: their P3 items, install banner on /pin (tablets) and /login (phones/tablets) → M11.0a, M11.0b — `frontend-dev`
- [x] M11.1b API: expenses list sorted by expense date desc (P3-11) — `backend-dev`
- [ ] M11.3 Tests: install-prompt unit tests + e2e for affected areas only (m6-layout, m9-device, m2-pos, m3-kds, m6-ux-features, expenses); full suite only before a deploy → M11.1, M11.2 — `qa-tester` (SKIPPED by user 2026-11-22: unit tests pass, e2e not run; partial e2e/m11-ux.spec.ts left in place)
- [x] M11.4 Review → M11.3 — `reviewer` (no critical; major /pin banner overlap fixed as a one-row pill in the top row; /login strip only when the banner shows; doc line fixed; unfinished e2e/m11-ux.spec.ts marked test.skip)
- [x] M11.6 (closed in M13.4: m11-ux 20/20 un-skipped, foreign/unknown expenses cursor API test added; deferred, tests skipped) Finish e2e/m11-ux.spec.ts; API test for an expenses cursor from another tenant or an unknown id; run the POS/KDS e2e before the next deploy — `qa-tester`. Done 2026-11-22: m2-pos, m3-kds, m6-ux-features, m5-device, m1-offline, m3-shifts, m4-accounting, smoke, m5-polish = 21/21 after the P3-26 fix (the cart header «أُرسل للمطبخ» chip had been lost); still open: finish e2e/m11-ux.spec.ts and the foreign-tenant cursor API test
- [x] M11.5 Checkpoint: the user verifies visually (approved 2026-11-22)

## M12: Phone FAB for primary actions (deployed to Railway 2026-11-22, `0060b80`)
Decision (user, 2026-11-22): on phones, each back-office page's primary "create" action (New expense, New item, …) becomes a floating action button at the bottom, mobile-native. Master defaults (Material 3 / iOS practice): phones only (< 768 px); one FAB per screen, create actions only (Print/CSV stay); an extended FAB (icon + label) that collapses to icon-only while scrolling down; bottom-end corner above the tab bar and safe area; on tabbed pages it follows the active tab. Tests: unit + affected e2e only.
- [x] M12.1 FAB component + wiring on every back-office page with a primary create action; header button hidden on phones — `frontend-dev`
- [x] M12.2 (closed in M13.4: m6-layout 12/12, m9-device 31 + 4 switcher tests) Affected e2e (m6-layout, m9-device, plus any spec that clicks these buttons at phone size) → M12.1 — master. SKIPPED by user 2026-11-22: the first run failed 3 logins (e2e DB seeded from the developer .env; fixed in e2e/prepare-db.ts by pinning the demo credentials); the re-run had only reached 2/41 after 10 min when stopped. Before the M12 deploy (user choice): m6-layout:193 (phone 390, AR+EN, every back-office screen + FAB) passed in 4.0 min; the rest of m6-layout + m9-device still to run

## M13: Multi-branch (client demo) (deployed to Railway 2026-11-22, `67887e9`)
Decisions (user, 2026-11-22): goal is closing the current client. Scope in PRD §11: shared menu with per-branch availability (no per-branch prices); branch-scoped access for users with a branch, enforced server-side, owner sees all + consolidated; per-branch name/address/phone/CR on receipts, VAT number stays on the tenant; demo seed gets a 2nd branch with ~2 weeks of history. Tests: unit + affected e2e only.
- [x] M13.0 Contract (§19, #144–#152; user 2026-11-22: Jeddah manager = admin bound to B02, receipt prints branch CR else company CR, B01 renamed «فرع الرياض»): branch CRUD API + DTOs, per-branch availability table and sync pull filter, branch-scope rule for every back-office route (incl. reports/dashboard/expenses/shifts), owner branch switcher state, receipt header fields, seed plan, ownership split, decision log — `architect`
- [x] M13.0b Contract amendment (#153): drop the per-branch CR (user 2026-11-22: 2025 Saudi CR law = one CR per business; CR stays on the tenant) → then follow-ups: receipt rule revert (`accounting-zatca-specialist`), Branch CR field removal (`frontend-dev`), guide text (`docs-writer`) — `architect`
- [x] M13.1 API: branches CRUD, availability, branch-scope enforcement on all routes, pull filtered by device branch, seed 2nd branch + history → M13.0 — `backend-dev`
- [x] M13.2 Receipt branch header fields (+ ZATCA QR seller fields unchanged) in shared, with tests → M13.0 — `accounting-zatca-specialist`
- [x] M13.3 Back office: branches screen, branch switcher (owner), branch fields on devices/areas/tables/staff, per-branch availability toggles, reports/dashboard consolidated vs branch; POS hides unavailable items; AR/EN → M13.0 — `frontend-dev`
- [x] M13.4 Tests: branch-isolation API tests (manager of branch A cannot read/write branch B), availability in POS, affected e2e → M13.1–M13.3 — `qa-tester`
- [x] M13.5 Guide: branches chapter (AR/EN) → M13.0 — `docs-writer`
- [x] M13.6 Review (no critical/major; 3 minors fixed by frontend-dev, #154 logged for category hiding) → M13.4 — `reviewer`
- [x] M13.7 Checkpoint: approved by the user 2026-11-22 (commit + deploy). Full pre-deploy e2e SKIPPED by the user (affected specs had passed in M13.4; offline specs not run). Deployed api + web, demo:reset:railway done (2 branches, next device P01), health OK

## M14: Go-live (deployed to Railway `demo` 2026-11-22, `82e10c6`)
Approved by the user 2026-11-22 (scope only; tasks to be written when the milestone starts). Start it by sending the prompt in `docs/prompts/M14-go-live.md`.
1. Tenant management console from day zero (platform super-admin, separate auth; create/list/edit/suspend tenants, owner password reset, usage, audit log) + separate Railway `demo` and `production` environments
2. Opening balances screen per branch (balanced posting rule in shared)
3. Monitoring (external health alert, readable error logs). Backups moved to the backlog (user, 2026-11-22)
4. Deactivating a branch blocks its staff logins and device tokens automatically
- [x] M14.0 Contract (§20, #155–#165; user 2026-11-22: no custom domain, console at /platform; suspended tablets upload queued sales only after reactivation; current Railway env becomes `demo`, new empty `production`): platform auth realm + tenant console API/screens, suspension rule, opening-balance posting rule + edit/correction policy, branch-deactivation access rule, environments, file ownership, decision log — `architect`
- [x] M14.0r Railway backups/monitoring options (done: native scheduled backups and resource alerts likely need Pro; no health/crash alert, so an external checker; logs 7 d Hobby / 30 d Pro) — `researcher`
- [x] M14.1 API: platform admins + auth, tenant CRUD/suspend/usage/audit, owner password reset, suspension enforcement, branch-deactivation enforcement, opening-balances endpoint, platform admin seed → M14.0 — `backend-dev`
- [x] M14.2 Opening-balance posting rule in shared, with balance tests → M14.0 — `accounting-zatca-specialist`
- [x] M14.3a Web: platform console (login, tenants list/detail/create, usage, audit) → M14.0 — `frontend-dev`
- [x] M14.3b Web: tenant side (blocked screens + gate, forced password change, opening-balances screen, branch deactivation UI) → M14.0 — `frontend-dev`
- [x] M14.3c Device blocking in sync (403 access codes pause sync, keep outbox/binding, resume on reactivation) → M14.0 — `offline-sync-engineer`
- [x] M14.4 (done; Railway `demo`: platform variables set, api + web deployed, platform admin bootstrapped, demo:reset done, live platform login verified; UptimeRobot keyword monitor on /api/v1/health ("db":"ok", 5 min, email) created by the user and Up; repo side: compose/env, platform:bootstrap scripts, RAILWAY.md §8–§11, docs/PLATFORM.md, UptimeRobot steps; env renamed to `demo` by the user; Railway variables + deploy + bootstrap pending approval) Railway (user 2026-11-22: no `production` env yet, to save quota): rename the current env to `demo` + `DEPLOY_ENV=demo` + platform admin bootstrap, write the steps for creating `production` later, external uptime alert on /api/v1/health (free checker, devops picks; user creates the account), how to read logs; runbook in docs/RAILWAY.md → M14.0r — `devops` + user (login)
- [x] M14.5 Guide AR/EN: opening balances, branch deactivation (ch. 11), suspended account → M14.0 — `docs-writer`
- [x] M14.6 Review (no critical; 2 major + 5 minor fixed: prod config/env, platform secret required outside dev, tokens rejected after password change (#170), idempotent clear, deleted tenant blocked, VAT excluded from opening balances (#171) + new 1106/2105 accounts (#173, user), deviations logged #166–#172) — `reviewer`
- [x] M14.7 Checkpoint: approved by the user 2026-11-22; deployed to Railway `demo`

## M15: UX polish 3 (back office) (deployed to Railway `demo` 2026-11-23, `f207df7`)

Deployed to Railway `demo` on 2026-11-23 (web only, commit f207df7).
Approved by the user 2026-11-22. Spec: `docs/features/backoffice-ux-polish-3.md` (from two `ux-designer` reviews of `/admin/settings` as a sample of the back office). Scope: all P1–P3 findings, plus the user menu, sidebar groups, live receipt preview, section icons and skeletons. Form pages are start-aligned. Web only: no DB/API/sync/money changes. Visual sign-off by the user (no screenshots).
- [x] M15.0 (done: docs/ux/M15-SPEC.md + DESIGN-SPEC §2–§5.2 amended; no device form exists, so D20 skips it; the station form is NameSortDialog in shared.tsx) Design spec: exact tokens (strong input border, disabled style), sizes, icons, sidebar groups, user menu, save bar, drop zone, section card header, skeletons, receipt preview layout; update docs/ux/DESIGN-SPEC.md (§4, §5.1, §5.3) + file ownership split for M15.1/M15.2 — `ux-designer`
  - Decisions (user, 2026-11-22, after M15.0): a dirty sheet form asks on backdrop/Esc/× but its Cancel button closes without asking; switching branch with a dirty form asks first; the stronger input border and solid disabled style apply app-wide (POS, KDS, platform console too, through the shared components; no POS screen edited).
- [x] M15.1 (done: typecheck/lint clean, web unit 725/725 combined with M15.2) Shell (spec A1–A7): full-width save bar, one brand lockup, user menu, sidebar groups + icons, start-aligned forms, all-branches note slot, skeletons → M15.0 — `frontend-dev`
- [x] M15.2 (done: +14 unit tests for digits/useForm; lib/digits.ts is separate from the POS validate.ts) Shared form kit (spec B8–B15): `useUnsavedGuard`, save states + Discard, disabled style, validation timing + focus first invalid, digit normalisation, input border token, logo drop zone, suffix/counter → M15.0 (parallel with M15.1, exclusive files) — `frontend-dev`
- [x] M15.3 (done: preview = unchanged Receipt80mm + shared VAT math, QR replaced by a DIYAF-PREVIEW marker; scope note shows with ≥2 active branches) Business settings (spec C16–C19): four sections, footers, title/label match, live receipt preview reusing `Receipt80mm` → M15.1, M15.2 — `frontend-dev`
- [x] M15.4 (done: all forms migrated, StationsPage via NameSortDialog; BranchSwitcher asks when dirty; web unit 733/733) Roll-out (spec D20): apply the shared kit to every other back-office form → M15.2 — `frontend-dev`
- [~] M15.5 (round 3 stopped by the user 2026-11-23: visual check by the user instead; round 2 was 67/68, the in-flight-save bug since fixed) Tests: unit (guard, digit normalisation, validation timing, save states) + affected e2e only (m6-layout, m9-device, m11-ux, admin/menu/settings/expenses/branches specs) → M15.3, M15.4 — `qa-tester`
- [x] M15.6 (done: no critical; major decimal-comma money bug fixed (commas kept, "12,50" is an error); minors fixed: commit submitted values, bypass removed, ImageUpload focus; test gaps closed) Review → M15.5 — `reviewer`
- [x] M15.6a Fix round from the user's dashboard check (user, 2026-11-23: fix all inside M15): (1) header logo cell not vertically centred, short divider (`h-full` in HeaderBrand); (2) logo aligned with the sidebar icon column; (3) content start-aligned with a fixed gap from the sidebar instead of `mx-auto` centring (dashboard, lists and forms share one start edge); (4) dashboard subtitle date in a localised long format; (5) dashboard lower row on the same 4-column grid and gap as the KPI cards; (6) KPI cards consistent (comparison line or reserved space); (7) chart value labels sit just above each bar; (8) the top-sellers empty state fills and centres in its card, with muted text; (9) the "all reports" link moves into the chart card header; (10) sidebar group «القائمة» renamed «الأصناف» (EN "Menu" unchanged); (11) distinct Modifiers vs Settings icons → M15.6 — `frontend-dev`
- [x] M15.6b (done; e2e m15-ux B8, m13-branches and m9-device still use selectOption on the switcher, to be updated by QA) Dropdowns (user, 2026-11-23): (1) header branch switcher on tablet/desktop becomes a custom branded listbox popover (white rounded card + shadow like the user menu; 44–48 px rows with the branch name + muted city/address; «كل الفروع» first with a divider; selected = primary-soft + ✓ at the end; inactive greyed with a tag; full keyboard: arrows/Enter/Esc/typeahead; ARIA listbox; requestLeave kept). The phone keeps its bottom sheet. (2) Form `<select>`s stay native, progressively styled with `appearance: base-select` (brand font, rounded list, primary-soft highlight) where supported, falling back to the plain native list → M15.6a — `frontend-dev`
- [x] M15.7 Checkpoint: the user verified visually and approved on 2026-11-23 (commit; not deployed). Open before the next deploy: QA updates the e2e specs m15-ux (B8), m13-branches and m9-device for the new branch-switcher listbox, finishes the round-3 checks (two consecutive saves, header brand height, start edge at 1440/1920, the m4-accounting test count) and runs the full suite

## M16: AI assistant for owners «اسأل ضياف» (deployed to Railway `demo` 2026-11-23, `4346774`)
Approved by the user 2026-11-23 (goal: investor interest). Scope in PRD §14: chat panel + daily dashboard insight; owner + managers (branch-scoped like reports). Decisions (user, 2026-11-23): provider registry from day one (OpenAI first, more later), model is configuration; AI gateway = self-contained module inside the API with no DB access, extractable to a standalone service later (no new Railway service now); provider keys encrypted in the DB (master key from env), write-only, set in the platform console; platform console manages providers/models/prices, defaults and per-tenant AI config; per-tenant monthly cap in **USD**; usage + cost per tenant/model/month. Tests: unit + affected e2e only. Needs an OpenAI API key from the user (entered in the platform console).
- [x] M16.0r OpenAI lookup (done: Responses API + strict function tools, npm `openai` 7.62.0 (node ≥22), automatic prompt caching, candidates gpt-6.2-astra / gpt-6.2-sol / gpt-6-luna, no training on API data, 30-day abuse logs, no Saudi residency; streaming event names unverified) — `researcher`
- [x] M16.0 (done: ARCHITECTURE §21, #174–#193; packages/ai-gateway/src/types.ts, shared ai schemas/stubs, apps/api/src/db/schema/ai.ts; typecheck clean; gateway package.json + migration left to backend-dev) Contract: AI gateway module boundary + provider registry/adapter interface, encrypted key store, tool list (read-only, reuse report services, tenant/branch from JWT), endpoints + streaming, daily insight, usage/cost ledger + USD cap, platform-console AI screens/API, env vars, i18n keys, file ownership, decision log → M16.0r — `architect`
- [x] M16.1 (done: npm run ci green, 2725 unit tests; migration 0009; demo:reset seeds AI; live checks: fake stream, cashier 403, manager branch_scope 403, key never returned; 7 deviations sent to architect) API: gateway module, OpenAI + fake adapters, key encryption, tool runner, assistant + insight endpoints, USD caps, usage/cost ledger, platform AI API → M16.0 — `backend-dev`
- [x] M16.2 (done: web typecheck, 770 unit tests, build pass; help audience mapped; not yet run against the real /ai endpoints) Web: «اسأل ضياف» panel (chips, streaming, charts, offline note, phone), dashboard insight card, platform console AI screens (providers/keys/models/prices, defaults, per-tenant config, usage + cost), AR/EN → M16.0 — `frontend-dev`
- [x] M16.3 (done: m16-isolation 27/27, e2e m16-assistant 10/10 AR+EN; M15 debt cleared: m15-ux 27/27, m13-branches+m9-device+m6-layout+m4-accounting+smoke 54/54; ci 2753 green; no product bugs; full suite + pwa project not run) Tests (+ M15.7 e2e debt): tool scoping (tenant + branch isolation), quota, provider mocked; affected e2e → M16.1, M16.2 — `qa-tester`
- [x] M16.4 (done: ch. 12 AR/EN, index/glossary/FAQ, PLATFORM.md AI section; `<!-- VERIFY -->` labels to confirm after M16.2) Guide AR/EN: assistant chapter + what data is sent → M16.0 — `docs-writer`
- [x] M16.5 (done; flaky fake-adapter latency assertion fixed; ci 2756 green: no critical; major baseUrl key-capture fixed (key cleared on baseUrl change, https only); minors fixed: early-disconnect abort, writeHead in try/finally, no fake adapter in production, per-row key rotation + audit, demo-reset snapshot file, pickBranch wait, guide data note; ci green) Review → M16.3 — `reviewer`
- [x] M16.6 Checkpoint: approved by the user 2026-11-23; full e2e 133+3 fixed (a010176); deployed to Railway `demo` (api + web, AI_MASTER_KEYS set, demo:reset, /ai/status verified); investor brief v3 at ~/Desktop/Diyaf-Investor-Brief-v3.pdf

## Backlog
- Session restore: a reload during the first session restore appears to drop the session (seen by qa-tester in M16.3, m15-ux A5; worked around in the test). Low priority — `frontend-dev`/`backend-dev`
- Railway `production` environment (own Postgres, volume, secrets, no `SEED_*`, platform admin bootstrap) per §20.7 / #164. Deferred by the user 2026-11-22 to save Railway quota; must exist before the first real client's data goes in — `devops` + user
- Backups: Railway Pro plan (native scheduled volume backups of Postgres + uploads, resource alerts, 30-day logs) plus a nightly `pg_dump` to a Railway bucket and a tested restore runbook. Deferred by the user 2026-11-22 (plan decision pending); research in M14.0r. Must be done before real client data matters — `devops` + user
