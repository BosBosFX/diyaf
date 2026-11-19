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
- [ ] M2.1 ZATCA module: TLV QR, invoice hash/PIH chain, per-device counter, with tests — `accounting-zatca-specialist`
- [ ] M2.2 Order/cart domain: lines, modifiers, discounts, totals, VAT, in shared with tests — `accounting-zatca-specialist`
- [ ] M2.3 Outbox + `/sync/push` (idempotent), sync status UI hook, background retry — `offline-sync-engineer` + `backend-dev`
- [ ] M2.4 POS screens: category/item grid, modifier sheet, cart, order types, tables grid, hold/resume, discounts with manager PIN → M2.2 — `frontend-dev`
- [ ] M2.5 Payments (cash/card/split, change), invoice creation, 80mm bilingual receipt with QR, print → M2.1 — `frontend-dev`
- [ ] M2.6 Refund/credit note flow — `frontend-dev` + `backend-dev`
- [ ] M2.7 E2E: online order, offline orders then sync, QR decode check — `qa-tester`
- [ ] M2.8 Review — `reviewer`

## M3: Kitchen display and shifts
- [ ] M3.1 SSE ticket stream per branch/station, status updates API — `backend-dev`
- [ ] M3.2 KDS screen: tickets, timers, bump, station filter — `frontend-dev`
- [ ] M3.3 Shifts: open/close, cash in/out, expected vs counted, X/Z report (offline-capable) — `offline-sync-engineer` + `frontend-dev`
- [ ] M3.4 Tests + review — `qa-tester`, `reviewer`

## M4: Accounting and reports
- [ ] M4.1 Chart of accounts seed + posting rules for all events, with balance tests — `accounting-zatca-specialist`
- [ ] M4.2 Server posting on sync, expenses API, report queries (sales, VAT, journal, TB, P&L) → M4.1 — `backend-dev`
- [ ] M4.3 Reports and dashboard screens, expense form, print/export — `frontend-dev`
- [ ] M4.4 Tests (TB always balances, VAT report = sum of invoices) + review — `qa-tester`, `reviewer`

## M5: Demo polish
- [ ] M5.1 Run the full demo script from PRD end to end; fix gaps — master + owners
- [ ] M5.2 Production docker build (nginx web, built api), Caddy + mkcert HTTPS proxy for LAN tablets, PWA install on tablet, Lighthouse PWA check — `devops`
- [ ] M5.3 Demo guide (AR/EN) and reset-demo-data command — `devops`

## M6: Cloud (later, on request)
- [ ] M6.1 Railway deploy: Postgres, api, web, domains, env — `devops`
