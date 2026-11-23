# Diyaf POS: MVP Product Requirements

## Purpose
A demo-ready MVP to show a restaurant client in Saudi Arabia before the full product is built.
It must feel real: Arabic-first, branded, fast, works offline, prints compliant receipts, and shows the
owner their numbers.

## Users and roles
| Role | Logs in with | Can do |
|---|---|---|
| Owner/Admin | email + password | Everything: menu, staff, tables, devices, settings, reports, accounting |
| Cashier | 4–6 digit PIN on a registered device | Shifts, take orders, payments, refunds (refunds need manager PIN), print |
| Kitchen | PIN on a KDS device | View and bump kitchen tickets |

## Tenancy
Tenant (restaurant company) → Branch → Device. The data model is fully multi-tenant and multi-branch.
The MVP UI exposes **one tenant with one branch**, created by a seed script. Signup, subscriptions and
branch switching come after the MVP.

## MVP features

### 1. Back office (Admin)
- Restaurant settings: name AR/EN, VAT number (15 digits, starts and ends with 3), CR number, address, logo, receipt footer.
- Menu: categories, items (name AR/EN, price incl. VAT, image, kitchen station, active flag).
- Modifier groups: single or multi choice, min/max, price delta (e.g. Size, Extras, "بدون بصل").
- Tables: areas plus tables with capacity.
- Staff: users, roles, PINs.
- Devices: register a POS/KDS device, which receives a device code used for invoice numbering.

### 2. Cashier POS (offline-capable)
- Category grid → item grid → modifier sheet → cart.
- Order types: **dine-in** (pick a table), **takeaway**, **delivery** (customer name/phone).
- Discounts: % or fixed, on a line or the whole order, with a reason. Manager PIN above a threshold.
- Payments: cash (with change calculation), card (recorded manually, no terminal integration), split across methods.
- Receipt: printable 80mm layout, bilingual, **ZATCA Phase 1 QR**, simplified tax invoice label, VAT breakdown.
- Send to kitchen, hold/resume order, cancel (before payment), full refund (after payment, creates a credit note).
- Table grid: free / occupied / awaiting payment.
- Offline: an "offline" badge, all of the above keeps working, and orders sync automatically with a pending-sync counter.

### 3. Kitchen Display (KDS)
- Live tickets by station, showing order type, table, items, modifiers and elapsed time (colour turns at 10 and 20 min).
- New → Preparing → Ready. The POS sees status changes.

### 4. Shifts and cash drawer
- Open shift with opening float. The POS refuses sales without an open shift.
- Cash in/out entries with a reason.
- Close shift: expected cash vs counted cash, showing the variance. **X report** (mid-shift) and **Z report** (on close), both printable.

### 5. Minimal accounting
- Seeded chart of accounts (Saudi-style, AR/EN names).
- Automatic double-entry journal posting for: sales (by payment method), VAT output, discounts, refunds/credit notes, cash in/out, shift variance, and expenses.
- Manual expense entry (category, amount, VAT input optional, paid from cash/bank).
- Reports with a date range: daily sales summary, sales by item/category, payment methods, **VAT return summary** (output − input), journal, trial balance, simple P&L.
- Dashboard: today's sales, orders, average ticket, top items, 7-day trend.

### 6. ZATCA (e-invoicing)
- Phase 1: QR on each simplified invoice as Base64 TLV (tags 1–5: seller name, VAT no., ISO timestamp, total incl. VAT, VAT amount).
- Phase-2-ready: per-device invoice counter, invoice UUID, previous invoice hash (PIH) and current hash stored. No Fatoora API in the MVP.

### 7. User guide and in-app Help (added 2026-11-20, user-approved)
- A non-technical end-user guide, Arabic first with an English edition, organised by role (cashier, kitchen, manager, owner). It explains how to use each screen and the business logic behind it: VAT-inclusive prices, shifts and cash variance, refunds, what each sale and expense does in the books, trial balance, P&L, VAT return and the ZATCA QR. It includes a glossary and an FAQ.
- The same content is readable inside the app on a Help page (works offline, follows the AR/EN toggle).

### 8. UX extras (added 2026-11-20, user-approved in M6)
- The cashier's PIN session survives a page reload on the registered device.
- The demo seed includes a few weeks of past sales, so the dashboard trend and P&L look like a real restaurant.
- Payment has a one-tap "card, full amount" button. Discounts offer preset reasons, and the cashier can still type one.
- The KDS has a "served" step after Ready.
- Amounts use the Saudi Riyal sign, with the number first. Times are 12-hour with ص/م (AM/PM in English).

### 9. App-like layout (added 2026-11-20, user-approved in M6)
- Every screen behaves like an app, not a web page: the page itself never scrolls, the header and side navigation stay fixed, and only the content area scrolls.
- It works on desktop, tablet and phone (the POS and KDS are tablet and desktop only, see §10), and feels native on phones (touch-first, bottom sheets, safe areas, no accidental zoom).
- The side navigation can be collapsed and expanded, and the choice is remembered.

### 10. Supported devices (added 2026-11-21, user-approved for M9)
- The back office runs on phone, tablet and desktop, and every page is usable at 360 px wide with no sideways page scroll.
- The POS (including PIN sign-in and device setup) and the KDS run only on tablets and desktops. On a phone (the device screen's short side is under 600 px, decision #141) they show a clear "needs a tablet or a computer" screen. A window narrower than 768 px (a small tablet held upright, split screen, or a narrowed desktop window) is asked to turn to landscape or widen the window.
- Details: `docs/features/device-policy-phone-backoffice.md`.

### 11. Multi-branch (added 2026-11-22, user-approved for M13)
- The owner manages branches (create, edit, deactivate). Each branch has its own name (AR/EN), address and phone, shown on that branch's receipts. The CR number and the VAT number stay on the company and print on every branch's receipts (one CR per business covers all branches under the 2025 Saudi CR law).
- One shared menu for all branches; an item or category can be marked unavailable in a given branch, and the POS in that branch hides it.
- Floor (areas, tables), devices, staff, shifts and sales belong to a branch. Users with a branch see and edit only that branch, enforced on the server; the owner (no branch) sees every branch, switches between them, and sees consolidated reports and dashboard.
- The demo seed has a second branch with its own tables, staff, device and about two weeks of sales history, so per-branch and consolidated reports both look real.

### 12. Go-live (added 2026-11-22, user-approved for M14)
- **Tenant management console**: a platform super-admin area above all tenants, with its own users, login and token audience (never a tenant role). Create a tenant (business name AR/EN, VAT, CR, logo, timezone, first branch, standard chart of accounts, default settings, owner login via invite or forced-change temporary password); list, search and edit tenants; suspend/reactivate (all logins and device tokens get a clear "suspended" error, data kept); reset an owner's password; per-tenant usage (branches, devices, invoices in the last 30 days, last sync); audit log of every platform action. The first platform admin comes only from a seed/env step.
- **Environments**: a Railway `demo` environment (keeps `demo:reset`) and a separate `production` environment for real clients.
- **Opening balances**: per branch, the owner enters the opening cash box, bank and other balances once; a posting rule creates a balanced opening entry against capital. Manual journal entries stay forbidden.
- **Monitoring**: an external uptime alert on the health endpoint; readable error logs. (Backups moved to the backlog by the user on 2026-11-22.)
- **Branch deactivation blocks access**: deactivating a branch blocks its branch-bound staff logins and its device tokens with a clear error.

### 13. Back-office UX polish 3 (added 2026-11-22, user-approved for M15)
- Back-office forms never lose unsaved edits silently, show a clear saved/unsaved state with Discard, report errors on blur or save (jumping to the first one), and accept Arabic-Indic digits and pasted spaces in numeric fields.
- The shell gets one brand lockup, a user menu, a grouped sidebar with distinct icons, a full-width save bar aligned with the form, start-aligned form pages and loading skeletons.
- Business settings is split into four sections and gets a live 80 mm receipt preview.
- Details: `docs/features/backoffice-ux-polish-3.md`.

### 14. AI assistant for owners «اسأل ضياف» (added 2026-11-23, user-approved for M16)
- A chat panel in the back office (phone and desktop): the owner or a manager asks in Arabic or English about sales, branches, items, hours, payments, expenses, VAT and shift variances, and gets a short answer with real numbers (optionally a small chart) and suggested-question chips.
- A daily insight card on the dashboard: a short automatic summary of what changed (e.g. a day above normal, a fast-growing item).
- Providers: **OpenAI** first (user choice), behind a provider registry so more providers can be added as adapters later; provider and model are configuration, never code. Built as a self-contained AI gateway module inside the API that never touches the DB, ready to extract into its own service later (user, 2026-11-23). Provider keys are stored encrypted in the DB, set from the platform console, write-only.
- Platform console (platform owner): manage providers, keys, models and price per 1M tokens; default provider/model and default monthly cap; per tenant: AI on/off, provider/model override, monthly cap **in USD**, daily insight on/off; token usage and cost per tenant, model and month, with platform totals; every change audited.
- The model only calls read-only tools that reuse the existing report logic; tenant and branch come from the JWT, never from the model. Owner sees all branches; a branch-bound manager only gets answers about their branch (same rule as reports). Cashiers and kitchen staff have no access.
- Needs network (offline shows a clear note; the POS is unaffected). Only aggregated figures are sent to the provider, no personal data. Per-tenant usage log and monthly cap, visible in the platform console.

## Out of scope (post-MVP)
Subscriptions/billing, self-serve signup, inventory/recipes/COGS, payment terminal integration,
delivery-app integrations, loyalty, per-branch prices, ZATCA Phase 2 API, native apps, hardware printers via ESC/POS (browser printing only).

## Demo acceptance (the "client demo script")
1. Admin logs in, shows the branded Arabic back office, edits a menu item and switches to English.
2. Cashier opens a shift and takes a dine-in order with modifiers and a discount. It appears on the KDS live.
3. Kitchen bumps it to ready. The cashier takes a split payment and prints a receipt with a scannable QR that a ZATCA QR reader app accepts.
4. **Network off**: the cashier takes 3 more orders and prints receipts. **Network on**: they sync, and the KDS and reports update.
5. Close shift with a Z report. The owner opens the dashboard, VAT report, trial balance (balanced) and P&L.
6. Installs as a PWA on a tablet and opens offline.
