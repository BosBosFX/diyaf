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

## M1: Menu and back office
- [ ] M1.1 Catalog API: categories, items, modifier groups, tables/areas, staff, devices, settings (CRUD, tenant-scoped) — `backend-dev`
- [ ] M1.2 Back office screens for the above, image upload, VAT/CR number validation — `frontend-dev`
- [ ] M1.3 Dexie schema + `/sync/pull` for reference data, app-shell precache — `offline-sync-engineer`
- [ ] M1.4 Demo seed: realistic Saudi restaurant menu (AR/EN, images, modifiers) — `backend-dev`
- [ ] M1.5 Tests + review — `qa-tester`, `reviewer`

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
