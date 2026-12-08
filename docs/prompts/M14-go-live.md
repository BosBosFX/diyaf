# Prompt: plan and run M14 "Go-live"

Copy everything below the line and send it to Claude in this repo.

---

Plan and run milestone **M14: Go-live** for Diyaf. Follow the orchestration loop in CLAUDE.md:
1. architect writes the contract
2. workers run in parallel, each with exclusive file ownership
3. reviewer goes over the diff
4. checkpoint with me

The scope below was approved by me on 2026-11-22. Add it to docs/PRD.md as a new section, "Go-live (added 2026-11-22, user-approved for M14)", and replace the M14 placeholder in docs/ROADMAP.md with real tasks.

Context:
- M13 Multi-branch is live on Railway (`67887e9`).
- Today the only tenant is the demo seed. Nothing in the app creates a tenant.
- `demo:reset` refuses to run when a non-demo tenant exists.

Scope:

1. **Tenant management console, from day zero.** No CLI-first step.
   - A platform super-admin area above all tenants. It is **not** a tenant role: it needs its own users table, its own login and its own token audience, and tenant tokens must never reach it, or the reverse.
   - Create a tenant: business name AR/EN, VAT number, CR, logo, timezone, the first branch, the standard chart of accounts, default settings, and an owner login (invite link or temporary password that must be changed).
   - List and search tenants, and edit their details.
   - Suspend and reactivate a tenant. Suspended means all user logins and device tokens get a clear "suspended" error. Data is kept.
   - Reset a tenant owner's password.
   - Per-tenant usage: branches, devices, invoices in the last 30 days, last sync.
   - An audit log of every platform action.
   - The first platform admin is created only by a seed/env step, never through a public endpoint.
   - **Separate Railway environments:** a `demo` environment that keeps `demo:reset`, and a `production` environment for real restaurants.
   - Ask me where the console lives (a route in the web app or its own subdomain) if the architect can't settle it.
2. **Opening balances screen**, for each branch. The owner enters the opening cash box, bank and other balances once. A posting rule in packages/shared creates a balanced opening entry against capital. Decide and log whether it can be edited before the first sale, and how a correction works afterwards. Manual journal entries stay forbidden.
3. **Backups and monitoring.**
   - Daily Postgres backups with a retention policy and a **tested restore** runbook in docs/RAILWAY.md.
   - An uptime alert on `/api/v1/health`.
   - Error logs I can read.
   - Have the researcher check what the Railway plan offers before building anything custom.
4. **Branch deactivation blocks access.** Deactivating a branch automatically blocks its staff logins (branch-bound users) and its device tokens with a clear error, instead of the owner doing it by hand. Update guide chapter 11 (the deactivation steps).

Also update the user guide (AR/EN) for each item. Report agent name and model for every dispatch.

Later, not in M14: silent thermal printing and cash drawer (ask me whether target restaurants use thermal printers), ZATCA Phase 2 (ask me which ZATCA wave applies), and inventory/COGS.
