# Diyaf (ضياف) — Restaurant POS for KSA

Cloud PWA point-of-sale for restaurants in Saudi Arabia, with offline support and minimal accounting.
**Current phase: personal product MVP, demo-ready.** Favour a convincing, working demo over completeness, but never
take shortcuts that would force a rewrite of the data model (multi-tenancy, money, invoice numbering).

Source-of-truth docs (read before working):
- `docs/PRD.md` — what the MVP does (scope, screens, acceptance criteria)
- `docs/ARCHITECTURE.md` — how it's built (stack, data model, sync, accounting, ZATCA) + decision log
- `docs/ROADMAP.md` — milestones and tasks, with status and owner agent
- `brand/` — logo, symbol and preview. Tokens are below.

## Stack
npm-workspaces monorepo, TypeScript everywhere.
- `apps/web` — Vite + React + TS PWA, Tailwind, vite-plugin-pwa (Workbox), Dexie (IndexedDB), TanStack Query, Zustand, react-i18next
- `apps/api` — Fastify + Drizzle ORM + PostgreSQL, zod validation, JWT auth, SSE for the live KDS
- `packages/shared` — domain types, zod schemas, money/VAT math, ZATCA QR (TLV), journal posting rules
- `docker-compose.yml` — postgres, api, web. Local first; Railway later.
- Tests: Vitest (unit/integration), Playwright (e2e).

## Non-negotiable conventions
- **Multi-tenant**: every business table has `tenant_id`, and branch-scoped tables also have `branch_id`. Every query is scoped by the tenant from the JWT, never trusting the client.
- **IDs**: UUIDv7, generated on the client for offline-created records (orders, payments, shifts).
- **Money**: integer halalas (1 SAR = 100). No floats. VAT is 15%, and menu prices are VAT-inclusive. VAT is computed per line and rounded half-up, all in `packages/shared`.
- **Invoices**: numbered sequentially *per device* (`<deviceCode>-<seq>`). Each invoice stores uuid, counter, previous-invoice hash and its own hash, ready for ZATCA Phase 2.
- **i18n**: Arabic (RTL) is the default and English is the toggle. No hardcoded UI strings. Use logical CSS (`ms-`/`me-`, `start`/`end`), never `left`/`right`.
- **Offline**: the POS must take orders, accept payment and print a receipt with no network. Writes go to the Dexie outbox and sync idempotently.
- **Accounting**: journal entries are created automatically by posting rules in `packages/shared`, never by hand in UI code. Every entry must balance.

## Brand tokens
Deep Green `#0B6653` (primary) · Ink `#172A2A` (text) · Sand `#D9B779` (accent) · Ivory `#F8F5EE` (background).
Font: **Tajawal** (Arabic + Latin). Tagline: "ضيافتك، بترتيب." Rounded corners, calm and clear: "وضوح في كل تفصيل".

## Commands
Keep this list current. Config comes only from env vars (`cp .env.example .env` first).
- `npm install`: install all workspaces (versions are pinned via `.npmrc` save-exact)
- `docker compose up -d postgres`: Postgres only (port 5432), for running api/web on the host
- `npm run dev`: api (:3000, tsx watch) + web (:5173, Vite) on the host; Vite proxies `/api` to the api
- `npm run dev:api` / `npm run dev:web`: run one app
- `docker compose up --build`: full dev stack (postgres + api + web, hot reload via bind mount); `docker compose down` to stop (`-v` wipes the DB)
- `npm run db:generate`: drizzle-kit generates SQL migrations into `apps/api/drizzle`
- `npm run db:migrate` / `npm run db:seed`: apply migrations / seed demo data
- `npm test`: Vitest across all workspaces (`npm run test:watch` to watch); `npm run e2e`: Playwright
- `npm run lint` / `npm run typecheck` / `npm run format` (`format:check` to verify)
- `npm run demo:reset`: wipe + migrate + reseed the dev DB (refuses if a non-demo tenant exists); first device code is `P01` again
- `npm run prod:up` / `prod:down` / `prod:logs`: local production stack (`docker-compose.prod.yml`, same images as Railway, http://localhost:8080). Needs a real `JWT_SECRET`, a different `PLATFORM_JWT_SECRET` and non-default `SEED_OWNER_PASSWORD`/`SEED_MANAGER_PASSWORD` in `.env`
- `npm run demo:reset:prod`: demo reset inside the local prod api container (also the first seed); `npm run demo:reset:railway`: same on Railway via `railway ssh` with the dedicated key `~/.ssh/id_ed25519_diyaf` (override with `RAILWAY_SSH_KEY`; runs with `SSH_AUTH_SOCK=` so other accounts' agent keys are ignored; needs `railway login` + `railway link` + the key registered on the Diyaf account; see `docs/RAILWAY.md`, demo guide in `docs/DEMO.en.md` / `docs/DEMO.ar.md`)
- `npm run platform:bootstrap`: create the first platform-console admin from `PLATFORM_ADMIN_EMAIL`/`PLATFORM_ADMIN_PASSWORD` (prints created/exists/password_reset/skipped; `db:seed` and `demo:reset` run it too). `platform:bootstrap:prod`: same inside the local prod api container; `RAILWAY_ENV=demo|production npm run platform:bootstrap:railway`: same on Railway via `railway ssh` (same key rules as `demo:reset:railway`, which now targets `${RAILWAY_ENV:-demo}`). Console at `/platform`; `PLATFORM_JWT_SECRET` and `DEPLOY_ENV` are required for demo/production (see `docs/PLATFORM.md`, `docs/RAILWAY.md`)
- `npm run ai:rotate-master-key` (`:prod` local prod container, `:railway` via `railway ssh`): re-encrypt stored AI provider keys after adding a new `AI_MASTER_KEYS` entry and switching `AI_MASTER_KEY_ACTIVE` (see `docs/PLATFORM.md`, `docs/RAILWAY.md` §12). Provider keys themselves are entered in the platform console at `/platform/ai`, never in env
- After pulling a change that adds a workspace package, refresh the dev containers' dependency volumes: `docker compose stop api web && docker compose rm -f api web && docker volume rm diyaf_node_modules diyaf_api_node_modules diyaf_web_node_modules && docker compose up -d --build api web`
- `npm run build`: api (tsup to `dist/server.js`) + web (Vite to `dist/`)
- `npm run ci`: lint + typecheck + test
- Health check: `curl http://localhost:3000/api/v1/health`

---

## Orchestration: how the main session works (MASTER)

The main session is the **master**. It plans, delegates, monitors and verifies. It does not write
feature code itself. The only exceptions are trivial edits under ~10 lines and updates to the docs/ROADMAP.

### Worker roster: route by task nature
| Task nature | Worker | Model |
|---|---|---|
| Schema, API contracts, module boundaries, trade-off decisions | `architect` | opus |
| Fastify routes, Drizzle schema/migrations, auth, tenancy, SSE | `backend-dev` | sonnet |
| React screens, components, RTL/i18n, Tailwind, brand UI | `frontend-dev` | sonnet |
| Dexie, service worker, outbox, sync protocol, conflicts | `offline-sync-engineer` | opus |
| VAT math, ZATCA QR/hash chain, chart of accounts, journal rules, financial reports logic | `accounting-zatca-specialist` | opus |
| Docker, compose, env, scripts, CI, later Railway | `devops` | sonnet |
| Writing and running unit/integration/e2e tests | `qa-tester` | sonnet |
| Review of every completed task's diff (correctness, tenancy leaks, money, security) | `reviewer` | opus |
| Looking up library docs, ZATCA specs, versions | `researcher` | haiku |
| UI/UX audit, design spec, visual sign-off (no code) | `ux-designer` | opus |
| End-user guide and help content (non-technical, AR/EN) | `docs-writer` | opus |

If a task spans two natures, split it: for example, the specialist writes the `packages/shared` logic and the dev wires it in.

### Loop for each milestone
1. **Plan**: read the ROADMAP milestone. If a contract is missing (DB tables, API shapes, shared types), send it to `architect` first. Contracts must exist before parallel implementation starts.
2. **Dispatch**: launch all *independent* tasks **in parallel** (several Agent calls in one message). When two coding workers run at once and may touch overlapping files, use `isolation: "worktree"`. Dependent tasks run in sequence, with the earlier result passed into the next prompt.
3. **Brief each worker fully**. Workers can't see this conversation, so every prompt contains: task ID and goal, files and docs to read, the contract to follow, acceptance criteria, and "return: files changed, how verified, open issues (≤200 words)".
4. **Monitor**: as results arrive, compare each against its acceptance criteria. Weak or failing result → `SendMessage` the same worker with specific fixes, or reassign. Never accept a "done" that wasn't verified.
5. **Verify**: send `qa-tester` to cover the milestone, then `reviewer` over the full diff. Fix the findings with the original owner.
6. **Checkpoint**: update `docs/ROADMAP.md` statuses, then **stop and report to the user**: what was built, how to see it (URL/commands), test results, open issues and decisions needed. Use AskUserQuestion for any decision. Commit only after the user approves the milestone.

### Rules
- Workers never spawn other agents. All coordination goes through the master.
- Any change to an architecture decision → `architect` updates the decision log in `docs/ARCHITECTURE.md` first.
- Scope creep (anything not in `docs/PRD.md`) → ask the user before building it.
- Keep the master's context lean: ask workers for summaries, not file dumps.
