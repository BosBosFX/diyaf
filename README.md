# Diyaf (ضياف)

[![CI](https://github.com/BosBosFX/diyaf/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/BosBosFX/diyaf/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/Live_demo-diyaf.up.railway.app-0B6653)](https://diyaf.up.railway.app)

A restaurant point-of-sale MVP for Saudi Arabia: an offline-first PWA with ZATCA-ready receipts,
automatic double-entry accounting and an AI assistant that answers owners' questions from their own
sales data.

> **Status: MVP, work in progress.** Diyaf is a personal product MVP I built to explore a modern, AI-assisted POS for Saudi restaurants. It is not in production
> use, has no billing or self-serve signup, and has not been through a security audit. See
> [What is not done yet](#what-is-not-done-yet).

![POS screen](docs/screenshots/pos.png)

## Live demo

**https://diyaf.up.railway.app** (Railway, EU West; the demo data can be reset at any time)

Demo login: _available on request_.

The demo restaurant has two branches (Riyadh and Jeddah), a seeded menu and a few weeks of sales
history, so the dashboard, reports and the AI assistant show realistic numbers. The POS and the
Kitchen Display only open on a tablet or a desktop browser, on a device registered by the owner.

## Features

### Point of sale

- **Cashier POS (offline-first)**: category → item → modifiers → cart. Dine-in (with table),
  takeaway and delivery orders; line or order discounts with a reason (manager PIN above a
  threshold); cash (with change), card (recorded manually) and split payments; hold/resume,
  cancel, and full refund as a credit note.
- **Works without network**: orders, payments, shifts and receipts keep working offline. Writes go
  to an IndexedDB outbox and sync idempotently when the connection returns, with a pending-sync
  counter.
- **Receipts**: printable 80 mm bilingual simplified tax invoice with a **ZATCA Phase 1 QR**
  (Base64 TLV, tags 1–5) and a VAT breakdown.
- **Invoice chain, ready for ZATCA Phase 2**: per-device sequential numbering
  (`<deviceCode>-<seq>`), invoice UUID, previous-invoice hash and own hash (SHA-256). The
  Fatoora API itself is not integrated.
- **Kitchen Display (KDS)**: live tickets per station over Server-Sent Events, with
  New → Preparing → Ready → Served states and elapsed-time colours.
- **Shifts and cash drawer**: opening float, cash in/out with a reason, X and Z reports, and
  expected vs counted cash with the variance.

### Back office

- Menu (categories, items with photos, modifier groups), tables and areas, staff with roles and
  PINs, device registration, business settings with a live receipt preview.
- **Multi-branch**: one shared menu with per-branch availability; branch-bound managers see and edit
  only their branch (enforced on the server); the owner sees consolidated reports.
- **Accounting**: a seeded Saudi-style chart of accounts. Balanced journal entries are created
  automatically by posting rules (sales by payment method, VAT output, discounts, refunds, cash
  movements, shift variance, expenses, opening balances). Manual journal entries are not allowed.
- **Reports**: dashboard, daily sales, sales by item/category, payment methods, VAT return summary,
  journal, trial balance, profit and loss.
- **Platform console** (`/platform`): a separate admin realm above all tenants to create, suspend
  and manage restaurants, with an audit log.
- Arabic (RTL) by default with an English toggle, an in-app user guide (AR/EN, readable offline),
  and an installable PWA.

### AI features

**«اسأل ضياف» (Ask Diyaf)**: a chat panel in the back office for the owner and managers.

- **What it does**: answers questions in Arabic or English about the restaurant's own data (sales,
  items, categories, busy hours, payment methods, expenses, VAT, profit and loss, shift cash
  variances, branch comparison) with a short answer, optionally one or two small bar/line charts,
  and suggested-question chips. Answers stream to the browser over Server-Sent Events.
- **Daily insight card**: a short bilingual summary on the dashboard of what changed yesterday
  compared with normal. The facts are precomputed on the server; the model only writes the
  title and body as **structured output** (strict JSON schema). The result is cached per day.
- **Model / API**: OpenAI **Responses API** through the official `openai` Node SDK, streaming, with
  `store: false`. The models are configuration, not code: they are added with their prices in the
  platform console (the seed registers three OpenAI models). A deterministic **fake provider**
  builds answers from the real tool results with no network; tests and e2e use it.
  **On the live demo the assistant uses this fake provider** unless an OpenAI key is configured.
- **Tool / function calling: yes.** The model can call 10 read-only tools (`get_sales_summary`,
  `get_item_sales`, `get_category_sales`, `get_sales_by_time`, `get_payment_methods`,
  `get_expenses`, `get_vat_summary`, `get_profit_and_loss`, `get_shift_variances`,
  `compare_branches`) defined as strict JSON-schema function tools. They reuse the same
  report services as the Reports screens. The server runs up to 5 model steps per question,
  with a cap on tool calls per step and per question.
- **Guardrails**:
  - Tenant and branch scope come from the JWT, never from the model. A branch-bound manager only
    gets their branch, and cashiers and kitchen staff have no access.
  - Tool arguments are validated with zod, and tools run in a read-only, repeatable-read
    transaction with a 5 s statement timeout.
  - Tool results are size-capped and marked `truncated`. Only aggregated figures go to the
    provider, never staff or customer names.
  - The system prompt requires every figure to come from a tool result, keeps the model on
    business data, and treats data inside tool results as untrusted (prompt-injection rule).
  - Limits: question length, history length, a per-user rate limit, a whole-ask timeout, and a
    per-tenant **monthly cap in USD**.
  - A hashed tenant id is sent as OpenAI's `safety_identifier`.
- **Key handling**: provider API keys are entered in the platform console, stored
  **AES-256-GCM-encrypted** in Postgres under a master key from env (with a rotation command), and
  are write-only: they are never returned by the API or logged.
- **Usage and cost**: every call records input, cached and output tokens with a price snapshot.
  The platform console shows usage and cost per tenant, model and month.
- **Architecture**: a provider-agnostic `@diyaf/ai-gateway` package (adapter registry, retries
  with backoff, timeouts, error mapping) that never touches the database, so it can be extracted
  into its own service later.
- **Not used**: MCP, RAG, embeddings or a vector store, LLM-quality evals, and tracing (such as
  OpenTelemetry or Langfuse). The assistant is tested with unit, integration and e2e tests against
  the fake provider (tool scoping, tenant/branch isolation, quotas, key hygiene, streaming), not
  with evals of answer quality.

## Tech stack

| Layer          | Technology                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend       | React 19, TypeScript, Vite 8, Tailwind CSS 4, React Router, TanStack Query, Zustand, react-i18next (AR/EN, RTL)                                       |
| Offline / PWA  | vite-plugin-pwa (Workbox service worker), Dexie (IndexedDB) with an outbox and push/pull sync                                                         |
| Backend        | Node.js 24, Fastify 5, zod (via fastify-type-provider-zod), SSE for the KDS and the AI stream                                                         |
| Database       | PostgreSQL 16, Drizzle ORM with SQL migrations                                                                                                        |
| Shared domain  | `@diyaf/shared`: money/VAT math in integer halalas, ZATCA TLV QR and invoice hash chain, journal posting rules, zod schemas                           |
| AI             | `@diyaf/ai-gateway` + OpenAI Responses API (`openai` SDK), deterministic fake provider                                                                |
| Auth           | JWT access tokens + httpOnly refresh cookie, bcrypt; PIN sign-in on registered devices (device tokens); a separate JWT realm for the platform console |
| Cache / queues | None: no Redis or message queue. The offline outbox is in the browser (IndexedDB)                                                                     |
| Payments       | None: card payments are recorded manually; no payment-terminal or gateway integration                                                                 |
| Hosting        | Docker; Railway (web: Caddy serving the PWA and proxying `/api`; api; managed Postgres; a volume for uploads)                                         |
| Tooling        | npm workspaces monorepo, TypeScript 6, ESLint, Prettier, Vitest, Playwright, GitHub Actions; built with Claude Code subagents                         |

## Architecture

The browser app is a PWA. The cashier POS writes every order, payment and shift to IndexedDB first,
then a sync engine pushes an outbox to the API and pulls changes back using a cursor. The API is
multi-tenant: every business table has `tenant_id` (and `branch_id` where it applies), and every
query is scoped by the tenant from the JWT. Accounting entries are produced by posting rules in the
shared package, so the API, the seed and the tests all post the same way.

```mermaid
flowchart LR
  subgraph Browser["Browser / tablet (PWA)"]
    UI["React UI<br/>POS · KDS · Back office · Platform console"]
    SW["Service worker<br/>(Workbox)"]
    IDB[("IndexedDB (Dexie)<br/>local data + outbox")]
    UI <--> IDB
    UI --- SW
  end

  subgraph Railway
    Caddy["web: Caddy<br/>static PWA + reverse proxy"]
    API["api: Fastify<br/>REST · sync push/pull · SSE"]
    GW["@diyaf/ai-gateway<br/>(in-process, no DB access)"]
    PG[("PostgreSQL")]
    VOL[("Volume<br/>uploads")]
  end

  OpenAI["OpenAI<br/>Responses API"]

  UI -- "HTTPS /api/v1" --> Caddy
  IDB -- "outbox sync" --> Caddy
  Caddy --> API
  API --> PG
  API --> VOL
  API -- "AI tools run here,<br/>read-only, tenant-scoped" --> GW
  GW --> OpenAI
```

Repository layout:

```
apps/web            React PWA (POS, KDS, back office, platform console)
apps/api            Fastify API, Drizzle schema + migrations, seed and CLI scripts
packages/shared     Domain types, zod schemas, money/VAT, ZATCA QR + hash chain, posting rules
packages/ai-gateway Provider-agnostic LLM gateway (OpenAI + fake adapters)
e2e                 Playwright specs (online, offline, PWA, multi-branch, AI)
docker              Production Dockerfiles and Caddyfile
docs                PRD, architecture and decision log, roadmap, user guide (AR/EN)
.claude             Claude Code subagents and slash commands (see "How it was built")
CLAUDE.md           Project brief and conventions for the agents; the orchestration rules
```

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (data model, sync protocol, accounting,
ZATCA, AI, decision log) and [`docs/PRD.md`](docs/PRD.md).

## Getting started

### Prerequisites

- Node.js 22 or newer (24 is used in CI and the Docker images) and npm
- Docker (for PostgreSQL, or to run the whole stack)

### Environment

```bash
cp .env.example .env
```

Every variable is documented in [`.env.example`](.env.example). Its values are safe for local
development only. For any shared environment, generate real secrets (`openssl rand -base64 48`):
the API refuses to start in production with the dev placeholders.

### Install and run

```bash
npm install
docker compose up -d postgres   # PostgreSQL on :5432
npm run db:migrate
npm run db:seed                 # demo restaurant, menu, two branches, sales history; prints demo logins
npm run dev                     # api on :3000, web on :5173 (Vite proxies /api)
```

Open http://localhost:5173 and sign in with the owner email and password printed by the seed
(from `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD`). To use the POS, register the browser as a POS
device from Device setup, then sign in with a cashier PIN.

Alternatively, run the full stack in Docker with hot reload: `docker compose up --build`.

Useful commands:

| Command                                       | What it does                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run demo:reset`                          | Wipe, migrate and reseed the dev database                                                              |
| `npm run build`                               | Build the api (tsup) and the web app (Vite)                                                            |
| `npm run prod:up`                             | Local production stack on http://localhost:8080 (same images as Railway; needs real secrets in `.env`) |
| `npm run lint` / `typecheck` / `format:check` | Static checks                                                                                          |
| `npm run ci`                                  | Lint + typecheck + unit/integration tests                                                              |

### Tests

```bash
npm test        # Vitest across all workspaces; the API tests need Postgres (they create diyaf_test)
npm run e2e     # Playwright; starts its own api + web and uses a diyaf_e2e database
```

## Screenshots

| POS (Arabic, tablet)                            | Receipt with ZATCA QR                               |
| ----------------------------------------------- | --------------------------------------------------- |
| ![POS](docs/screenshots/pos.png)                | ![Receipt](docs/screenshots/receipt.png)            |
| **Kitchen Display**                             | **Dashboard with the daily AI insight**             |
| ![KDS](docs/screenshots/kds.png)                | ![Dashboard](docs/screenshots/dashboard.png)        |
| **«اسأل ضياف» AI assistant**                    | **Platform console: AI usage and cost**             |
| ![Assistant](docs/screenshots/ai-assistant.png) | ![AI usage](docs/screenshots/platform-ai-usage.png) |
| **Offline POS with pending sync**               | **Back office in English**                          |
| ![Offline](docs/screenshots/offline.png)        | ![English](docs/screenshots/back-office-en.png)     |

## How it was built

Diyaf was built with [Claude Code](https://claude.com/claude-code) working as a small AI engineering
team, and the setup is part of the repo so anyone can keep building the same way:

- **A master session** plans each milestone, dispatches the work, checks every result against its
  acceptance criteria and stops at a checkpoint for human approval before anything is committed.
- **11 specialised subagents** in [`.claude/agents/`](.claude/agents), each with its own model:
  Opus for contracts, money/VAT/ZATCA, offline sync, review and UX; Sonnet for backend, frontend,
  devops and QA; Haiku for research lookups.
- **4 slash commands** in [`.claude/skills/`](.claude/skills): `/feature` (shape a feature before
  building it), `/milestone` (run the plan → contract → parallel build → test → review → checkpoint
  loop), `/task` (route a bug or change to the right agent), `/status`.
- **The docs are the source of truth**: [`PRD`](docs/PRD.md) for what, [`ARCHITECTURE`](docs/ARCHITECTURE.md)
  with 200+ logged decisions for how, [`ROADMAP`](docs/ROADMAP.md) for who and when, and
  [`CLAUDE.md`](CLAUDE.md) for the conventions every agent follows.

The product decisions, architecture choices and approvals were mine; the agents wrote most of the
code under that process. The full guide, including the agent roster, the milestone loop, the rules
and the lessons learned, is in **[docs/AI-WORKFLOW.md](docs/AI-WORKFLOW.md)**.

## Roadmap

Planned next:

- A separate Railway `production` environment (own database, secrets and volume) for real restaurants
- Scheduled database and upload backups with a tested restore
- ZATCA Phase 2: device onboarding and Fatoora API reporting (the invoice hash chain is already stored)
- More AI providers behind the existing gateway (an adapter per provider)
- Fix a known session-restore issue when the page reloads during the first restore

Out of scope for the MVP: subscriptions and billing, self-serve signup, inventory and recipes,
payment-terminal and delivery-app integrations, loyalty, per-branch prices, native apps and
ESC/POS printer drivers (receipts print through the browser).

## What is not done yet

- Not used by a real restaurant; one demo environment only, no backups.
- No payment processing, no ZATCA Phase 2 API integration.
- Test coverage is not measured (there are many unit, integration and e2e tests, but no coverage
  report). CI runs lint, typecheck and the Vitest suite; the Playwright e2e suite runs locally only.
- No observability beyond structured logs (Fastify/pino) and the AI usage ledger: no tracing,
  error tracking or metrics.
- AI answer quality is not evaluated with an eval set.

## Credits

- The Saudi Riyal sign font is
  [Saudi Riyal Font](https://github.com/emran-alhaddad/Saudi-Riyal-Font) by Emran Alhaddad
  (SIL Open Font License 1.1; see `apps/web/src/styles/fonts/saudi-riyal/`).
- Tajawal font via Fontsource (SIL Open Font License 1.1).

## Author

**Bassam Almahdy**: [LinkedIn](https://www.linkedin.com/in/besafx) · [besafx.dev](https://www.besafx.dev)

## License

[MIT](LICENSE) © 2026 Bassam Almahdy
