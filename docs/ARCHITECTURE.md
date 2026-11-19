# Diyaf: Architecture

> Owned by the `architect` agent. Workers follow this and propose changes through the master.
> This is the contract for M0–M4. Any change goes through `architect`, who logs it in the decision log at the end.

---

## 1. Layout and build

### 1.1 Workspaces
npm workspaces, ESM everywhere (`"type": "module"` in every package.json). Runtime: Node 24 LTS (`node:24-alpine` in Docker).

| Path | Package name | Role |
|---|---|---|
| `apps/api` | `@diyaf/api` | Fastify API + Drizzle + migrations + seed |
| `apps/web` | `@diyaf/web` | React PWA: POS, KDS and back office as routes in one app |
| `packages/shared` | `@diyaf/shared` | Pure TS: types, zod schemas, money/VAT, id, ZATCA, order math, posting rules |

`docker-compose.yml`: `postgres` (postgres:16, port 5432), `api` (3000), `web` (5173 in dev with Vite; nginx in prod mode).

### 1.2 How apps consume `@diyaf/shared` (no build step)
- `packages/shared/package.json`: `"exports": { ".": "./src/index.ts" }`, `"types": "./src/index.ts"`. Single barrel export. No `dist`.
- Apps depend on it as `"@diyaf/shared": "*"` (the workspace symlink).
- **Vite** transpiles the linked TS source directly. **tsx** (API dev, seed, scripts) transpiles it too. **Vitest** likewise.
- **API prod build**: `tsup` (esbuild) bundles `src/server.ts` to `dist/server.js` with `noExternal: [/^@diyaf\//]`, so shared is inlined and npm deps stay external. Run with `node dist/server.js`.
- **Type-checking**: `tsc --noEmit -p <workspace>` per workspace. No project references and no `composite`.
- Root `tsconfig.base.json`: `target ES2023`, `module ESNext`, `moduleResolution Bundler`, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`, `skipLibCheck`, `resolveJsonModule`. Relative imports are **extensionless** everywhere (valid under Bundler resolution; tsx, Vite and tsup all resolve them).
- Rule: `apps/api/src/db/schema/**` must **not** import `@diyaf/shared`; it imports only drizzle. This keeps drizzle-kit's loader simple. Enum value lists are duplicated as `as const` arrays in `schema/_enums.ts`, and a unit test asserts they equal the shared constants.

### 1.3 Folder tree
```
/
├─ package.json                 workspaces: ["apps/*","packages/*"]; root scripts
├─ tsconfig.base.json
├─ eslint.config.js  .prettierrc  vitest.workspace.ts (or projects in vitest.config.ts)
├─ docker-compose.yml  .env.example
├─ docs/  brand/
├─ packages/shared/
│  ├─ package.json  tsconfig.json
│  └─ src/
│     ├─ index.ts               barrel (re-exports every module below)
│     ├─ constants.ts           VAT_RATE_BP, ROLES, DEVICE_TYPES, ORDER_TYPES, … (as const arrays + types)
│     ├─ money/                 index.ts, money.test.ts            (M0.5)
│     ├─ vat/                   index.ts, vat.test.ts              (M0.5)
│     ├─ id/                    index.ts, id.test.ts               (M0.5)
│     ├─ zatca/                 qr.ts, hash.ts, invoice-number.ts, *.test.ts   (M2.1)
│     ├─ order/                 totals.ts, discounts.ts, shift.ts, *.test.ts   (M2.2, M3.3)
│     ├─ posting/               chart-of-accounts.ts, rules.ts, *.test.ts      (M4.1)
│     └─ schemas/               zod: common.ts, errors.ts, auth.ts, devices.ts, catalog.ts,
│                               floor.ts, staff.ts, settings.ts, uploads.ts, sync.ts, kds.ts, reports.ts, expenses.ts
├─ apps/api/
│  ├─ package.json  tsconfig.json  tsup.config.ts  drizzle.config.ts
│  ├─ drizzle/                  generated SQL migrations + meta (drizzle-kit generate), committed
│  ├─ test/                     helpers.ts (test DB, buildApp, login helpers), global-setup.ts
│  └─ src/
│     ├─ server.ts              entry: loads env, buildApp(), listen
│     ├─ app.ts                 buildApp(opts): registers plugins + routes (tests use app.inject)
│     ├─ env.ts                 zod-parsed process.env, exported typed `env`
│     ├─ db/
│     │  ├─ client.ts           pg Pool + drizzle(pool, { schema, casing: 'snake_case' })
│     │  ├─ migrate.ts          programmatic migrator (used at boot in prod and by `db:migrate`)
│     │  ├─ change-seq.ts       nextChangeSeq(tx, tenantId)  (see §5.1)
│     │  └─ schema/
│     │     ├─ _common.ts       column helpers: id(), tenantId(), branchId(), timestamps(), version(), deletedAt(), changeSeq()
│     │     ├─ _enums.ts        as-const value lists used in CHECK constraints
│     │     ├─ tenancy.ts       tenants, branches, devices, users, refresh_tokens
│     │     ├─ catalog.ts       kitchen_stations, categories, items, modifier_groups, modifiers, item_modifier_groups
│     │     ├─ floor.ts         areas, tables
│     │     ├─ sales.ts         shifts, cash_movements, orders, order_lines, order_line_modifiers, payments, invoices, invoice_counters
│     │     ├─ accounting.ts    accounts, journal_entries, journal_lines, expenses
│     │     ├─ sync.ts          sync_ops
│     │     └─ index.ts         re-exports all
│     ├─ plugins/
│     │  ├─ errors.ts           AppError + setErrorHandler -> error envelope
│     │  ├─ auth.ts             decorates request.auth from Bearer JWT or device token; requireAuth/requireRole/requireDevice hooks
│     │  ├─ db.ts               decorates app.db
│     │  └─ events.ts           in-process branch event bus (SSE fan-out)
│     ├─ lib/                   passwords.ts (bcryptjs), tokens.ts (random token, sha256), scope.ts (tenant-scope helpers)
│     ├─ routes/
│     │  ├─ health/             index.ts
│     │  ├─ auth/               index.ts, service.ts, auth.test.ts
│     │  ├─ devices/            …
│     │  ├─ settings/ stations/ categories/ items/ modifier-groups/ areas/ tables/ users/ uploads/   (M1)
│     │  ├─ sync/               pull.ts, push.ts, handlers/<entity>.ts                                (M1.3, M2.3)
│     │  ├─ kds/                stream.ts, tickets.ts                                                (M3.1)
│     │  ├─ shifts/ reports/ expenses/ accounts/ dashboard/                                          (M3, M4)
│     │  └─ (each module: index.ts = fastify plugin registering routes; service.ts = DB logic; *.test.ts)
│     ├─ services/posting.ts    runs shared posting rules inside the sync/expense txn (M4.2)
│     └─ seed/
│        ├─ index.ts            `npm run db:seed` (idempotent): demo tenant, branch, owner, staff, CoA
│        ├─ chart-of-accounts.ts  inserts from @diyaf/shared posting/chart-of-accounts
│        ├─ demo-menu.ts        (M1.4)
│        └─ assets/menu/        demo photos <slug>.jpg + CREDITS.md (M1.4, §3.3 Uploads)
└─ apps/web/
   ├─ package.json  tsconfig.json  vite.config.ts  index.html
   ├─ public/                   brand/ (logo/symbol svg), icons/ (PWA 192/512/maskable), favicon.svg
   └─ src/
      ├─ main.tsx  App.tsx  router.tsx
      ├─ app/                   providers (QueryClient, i18n, theme), route guards (admin vs device session)
      ├─ styles/index.css       Tailwind v4 @theme brand tokens, Tajawal @font-face (self-hosted via @fontsource)
      ├─ i18n/                  index.ts, locales/{ar,en}/{common,auth,admin,pos,kds,shifts,reports}.json
      ├─ components/            ui/ (Button, Input, Dialog, Sheet, Badge, NumPad, …), layout/
      ├─ lib/                   api-client.ts (fetch + envelope + auth header), format.ts, sse.ts (fetch-stream SSE reader)
      ├─ stores/                auth-store.ts, device-store.ts, ui-store.ts (Zustand)
      ├─ db/                    dexie.ts (schema + versions), repos/                                   (M1.3)
      ├─ sync/                  pull.ts, outbox.ts, push.ts, status-store.ts, use-sync-status.ts       (M1.3, M2.3)
      ├─ print/                 Receipt80mm.tsx, ShiftReport.tsx, print.css
      └─ features/
         ├─ auth/               AdminLogin, RegisterDevice, PinPad (user pick + PIN)
         ├─ admin/              settings/, menu/, modifiers/, floor/, staff/, devices/
         ├─ pos/                catalog/, cart/, modifiers/, tables/, payment/, orders/
         ├─ kds/  shifts/  reports/  dashboard/  expenses/
```

---

## 2. Data model

### 2.1 Global column rules
- **Naming**: DB is `snake_case`. TS and JSON are `camelCase`. Drizzle runs with `casing: 'snake_case'`, so TS keys map automatically.
- **STD columns**, present on every table unless a table says otherwise:
  ```
  id          uuid PK                      UUIDv7, generated in app code (client for device-owned rows; server newId() otherwise). No DB default.
  tenant_id   uuid NOT NULL FK tenants.id
  created_at  timestamptz NOT NULL default now()   device-owned rows: the client timestamp from the payload
  updated_at  timestamptz NOT NULL default now()   set by server on every write ($onUpdate)
  version     integer NOT NULL default 1           +1 on each update (device-owned rows: value from device)
  deleted_at  timestamptz NULL                     soft delete; nothing business-related is hard-deleted
  ```
- **REF** = reference (server-authoritative, pulled to devices). Every REF table also has `change_seq bigint NOT NULL` and an index `(tenant_id, change_seq)`. See §5.1.
- **DEV** = device-owned transactional rows, created offline and pushed.
- **Branch-scoped** tables have `branch_id uuid NOT NULL FK branches.id`.
- **Money**: `bigint` in Drizzle `mode: 'number'`, always integer halalas and never negative unless stated. JS numbers are safe to 2^53 halalas. Aggregates use `sum(x)::bigint` with `.mapWith(Number)`, because pg returns numeric/bigint as strings otherwise.
- **Rates**: `integer` basis points (1500 = 15%).
- **Enums**: `text` + `CHECK (col IN (...))`, not pgEnum, so values can be added without enum migrations.
- **Timestamps**: `timestamptz`, Drizzle `mode: 'date'`. **Business dates**: `date` (`YYYY-MM-DD` in the tenant's timezone, Asia/Riyadh).
- **FKs**: `ON DELETE RESTRICT`, except where `CASCADE` is marked.
- **Tenancy integrity**: FKs reference `id`. Every server write must verify that any referenced id belongs to `auth.tenantId` (`lib/scope.ts: assertOwned(tx, table, ids, tenantId)`). Postgres RLS and composite tenant FKs are deferred (decision #13).
- The partial uniques below use `WHERE deleted_at IS NULL` where marked `(live)`.

### 2.2 Tables

```
tenants                                   (no tenant_id; it is the tenant) REF
  id uuid PK, slug text NOT NULL UNIQUE, status text NOT NULL default 'active' CHECK IN (active,suspended)
  name_ar text NOT NULL, name_en text NOT NULL
  vat_number text NULL        CHECK ~ '^3[0-9]{13}3$'
  cr_number text NULL         (10 digits; validated in zod)
  logo_url text NULL, receipt_footer_ar text NULL, receipt_footer_en text NULL
  timezone text NOT NULL default 'Asia/Riyadh', currency text NOT NULL default 'SAR'
  discount_approval_bp integer NOT NULL default 1000      discounts above this % of the order need a manager PIN
  sync_seq bigint NOT NULL default 0                       per-tenant change counter (§5.1)
  change_seq bigint NOT NULL default 0
  created_at, updated_at, version, deleted_at

branches                                  REF
  STD, change_seq
  code text NOT NULL (e.g. 'B01'), name_ar text NOT NULL, name_en text NOT NULL
  street text, building_no text, district text, city text, postal_code text, additional_no text, phone text   (all NULL; seller address for receipts and ZATCA Phase 2)
  is_active boolean NOT NULL default true
  UNIQUE (tenant_id, code)

users                                     REF (pulled without email/password_hash)
  STD, change_seq
  branch_id uuid NULL FK branches   NULL = all branches
  name_ar text NOT NULL, name_en text NOT NULL
  email text NULL (stored lower-case), password_hash text NULL (bcrypt), pin_hash text NULL (bcrypt)
  role text NOT NULL CHECK IN (owner,admin,manager,cashier,kitchen)
  is_active boolean NOT NULL default true, last_login_at timestamptz NULL
  UNIQUE (email) WHERE email IS NOT NULL AND deleted_at IS NULL     global: login is by email alone (decision #14)
  INDEX (tenant_id, branch_id)

devices                                   REF (own row only)
  STD, change_seq, branch_id NOT NULL
  code text NOT NULL            'P01','P02' (pos) / 'K01' (kds); server-assigned, per tenant
  name text NOT NULL, type text NOT NULL CHECK IN (pos,kds)
  station_id uuid NULL FK kitchen_stations   KDS filter; NULL = all stations
  token_hash text NOT NULL      sha256 hex of the device token
  token_issued_at timestamptz NOT NULL, last_seen_at timestamptz NULL, revoked_at timestamptz NULL
  UNIQUE (tenant_id, code), UNIQUE (token_hash)

refresh_tokens                            (no version/deleted_at/updated_at)
  id uuid PK, tenant_id, user_id uuid NOT NULL FK users ON DELETE CASCADE
  token_hash text NOT NULL UNIQUE, family_id uuid NOT NULL
  expires_at timestamptz NOT NULL, revoked_at timestamptz NULL, replaced_by uuid NULL
  user_agent text NULL, created_at
  INDEX (user_id), INDEX (family_id)

kitchen_stations                          REF  (tenant-level: same stations in every branch)
  STD, change_seq, name_ar, name_en NOT NULL, sort_order integer NOT NULL default 0

categories                                REF  (tenant-level menu; branch overrides are post-MVP)
  STD, change_seq, name_ar, name_en NOT NULL, color text NULL, image_url text NULL
  sort_order integer NOT NULL default 0, is_active boolean NOT NULL default true

items                                     REF
  STD, change_seq
  category_id uuid NOT NULL FK categories
  name_ar, name_en text NOT NULL, description_ar, description_en text NULL
  price bigint NOT NULL CHECK >= 0          VAT-inclusive
  vat_rate_bp integer NOT NULL default 1500
  image_url text NULL, station_id uuid NULL FK kitchen_stations, sku text NULL
  sort_order integer NOT NULL default 0, is_active boolean NOT NULL default true
  INDEX (tenant_id, category_id)

modifier_groups                           REF
  STD, change_seq, name_ar, name_en NOT NULL
  selection text NOT NULL CHECK IN (single,multi)
  min_select integer NOT NULL default 0, max_select integer NOT NULL default 1   CHECK max_select >= min_select AND min_select >= 0
  sort_order integer NOT NULL default 0

modifiers                                 REF
  STD, change_seq
  group_id uuid NOT NULL FK modifier_groups
  name_ar, name_en NOT NULL, price_delta bigint NOT NULL default 0 CHECK >= 0   VAT-inclusive
  is_default boolean NOT NULL default false, is_active boolean NOT NULL default true, sort_order integer NOT NULL default 0
  INDEX (tenant_id, group_id)

item_modifier_groups                      REF
  STD, change_seq
  item_id uuid NOT NULL FK items, group_id uuid NOT NULL FK modifier_groups, sort_order integer NOT NULL default 0
  UNIQUE (tenant_id, item_id, group_id) (live)

areas                                     REF, branch-scoped
  STD, change_seq, branch_id, name_ar, name_en NOT NULL, sort_order integer NOT NULL default 0

tables                                    REF, branch-scoped
  STD, change_seq, branch_id
  area_id uuid NOT NULL FK areas, name text NOT NULL (e.g. 'T5'), capacity integer NOT NULL default 4 CHECK > 0
  sort_order integer NOT NULL default 0, is_active boolean NOT NULL default true
  UNIQUE (tenant_id, branch_id, name) (live)

shifts                                    DEV, branch-scoped
  STD, branch_id, device_id uuid NOT NULL FK devices
  status text NOT NULL CHECK IN (open,closed)
  business_date date NOT NULL
  opened_by uuid NOT NULL FK users, opened_at timestamptz NOT NULL, opening_float bigint NOT NULL
  closed_by uuid NULL FK users, closed_at timestamptz NULL
  expected_cash bigint NULL, counted_cash bigint NULL, variance bigint NULL   (variance = counted − expected; may be negative)
  z_summary jsonb NULL        snapshot printed on the Z report (shared ShiftReport shape)
  UNIQUE (tenant_id, device_id) WHERE status = 'open'
  INDEX (tenant_id, branch_id, business_date)

cash_movements                            DEV, branch-scoped
  STD, branch_id, device_id FK, shift_id uuid NOT NULL FK shifts, user_id uuid NOT NULL FK users
  type text NOT NULL CHECK IN (in,out), amount bigint NOT NULL CHECK > 0, reason text NOT NULL
  business_date date NOT NULL
  INDEX (tenant_id, shift_id)

orders                                    DEV, branch-scoped
  STD, branch_id, device_id FK, shift_id uuid NOT NULL FK shifts
  ticket_no integer NOT NULL        per device, resets per shift; shown on KDS as '<deviceCode>-<ticket_no>'
  type text NOT NULL CHECK IN (dine_in,takeaway,delivery)
  status text NOT NULL CHECK IN (open,held,billed,paid,cancelled,refunded)
  table_id uuid NULL FK tables (required when type = dine_in; CHECK), guests integer NULL
  customer_name text NULL, customer_phone text NULL (delivery), note text NULL
  created_by uuid NOT NULL FK users
  discount_type text NULL CHECK IN (percent,amount), discount_value bigint NULL (bp when percent, halalas when amount)
  discount_reason text NULL, discount_approved_by uuid NULL FK users
  gross_total bigint NOT NULL       Σ line gross (before any discount)
  discount_total bigint NOT NULL    Σ line discounts + order discount
  total bigint NOT NULL             gross_total − discount_total (VAT-inclusive, payable)
  vat_total bigint NOT NULL, net_total bigint NOT NULL    CHECK total = net_total + vat_total
  sent_at, billed_at, paid_at, cancelled_at timestamptz NULL; cancel_reason text NULL
  business_date date NOT NULL
  INDEX (tenant_id, branch_id, status), INDEX (tenant_id, branch_id, business_date), INDEX (tenant_id, shift_id)

order_lines                               DEV, branch-scoped
  STD, branch_id, order_id uuid NOT NULL FK orders ON DELETE CASCADE
  line_no integer NOT NULL, item_id uuid NOT NULL FK items
  name_ar, name_en text NOT NULL (snapshot), station_id uuid NULL (snapshot, no FK)
  qty integer NOT NULL CHECK > 0
  unit_price bigint NOT NULL              item price snapshot (gross)
  modifiers_unit_total bigint NOT NULL    Σ modifier price_delta × modifier qty, per unit
  gross bigint NOT NULL                   (unit_price + modifiers_unit_total) × qty
  discount_type text NULL, discount_value bigint NULL, discount_reason text NULL
  line_discount bigint NOT NULL default 0
  order_discount_share bigint NOT NULL default 0   order discount allocated by largest remainder (shared)
  total bigint NOT NULL                   gross − line_discount − order_discount_share
  vat_rate_bp integer NOT NULL, vat bigint NOT NULL, net bigint NOT NULL   CHECK total = net + vat
  note text NULL
  kitchen_status text NOT NULL CHECK IN (pending,new,preparing,ready)   server/KDS-owned after 'new'
  sent_at, preparing_at, ready_at timestamptz NULL
  UNIQUE (tenant_id, order_id, line_no) (live), INDEX (tenant_id, branch_id, kitchen_status)

order_line_modifiers                      DEV
  STD, order_line_id uuid NOT NULL FK order_lines ON DELETE CASCADE
  modifier_id uuid NOT NULL FK modifiers, group_id uuid NOT NULL FK modifier_groups
  name_ar, name_en text NOT NULL (snapshot), price_delta bigint NOT NULL (snapshot), qty integer NOT NULL default 1
  INDEX (tenant_id, order_line_id)

payments                                  DEV, branch-scoped
  STD, branch_id, device_id FK, shift_id FK, order_id uuid NOT NULL FK orders, invoice_id uuid NOT NULL FK invoices
  kind text NOT NULL CHECK IN (payment,refund)
  method text NOT NULL CHECK IN (cash,card)
  amount bigint NOT NULL CHECK > 0        amount applied to the order (a refund is also positive)
  tendered bigint NULL, change_given bigint NULL   (cash payments only)
  reference text NULL (card approval/last4), received_by uuid NOT NULL FK users
  business_date date NOT NULL
  INDEX (tenant_id, order_id), INDEX (tenant_id, shift_id), INDEX (tenant_id, branch_id, business_date)

invoices                                  DEV, branch-scoped   (simplified tax invoices and credit notes)
  STD, branch_id, device_id FK, shift_id FK, order_id uuid NOT NULL FK orders
  -- id IS the ZATCA invoice UUID (cbc:UUID); there is no separate uuid column
  type text NOT NULL CHECK IN (simplified,credit_note)
  original_invoice_id uuid NULL FK invoices    required iff credit_note (CHECK)
  credit_reason text NULL                       required iff credit_note
  counter integer NOT NULL                      ICV, per device, shared by both types, starts at 1
  invoice_number text NOT NULL                  '<deviceCode>-<counter zero-padded to 6>', e.g. 'P01-000042'
  issued_at timestamptz NOT NULL                device clock; this exact value is encoded in the QR
  business_date date NOT NULL
  seller_name text NOT NULL, seller_vat_number text NOT NULL    snapshots used for the QR
  gross_total, discount_total, total, vat_total, net_total bigint NOT NULL   (positive for credit notes too)
  previous_hash text NOT NULL       PIH (base64); first invoice uses the ZATCA default PIH
  hash text NOT NULL                base64 SHA-256 of the canonical payload
  hash_scheme text NOT NULL default 'json-v1'   Phase 2 will switch to 'ubl-xml-v1' while the chain continues
  qr_base64 text NOT NULL           TLV tags 1–5
  chain_ok boolean NOT NULL default true   server flag: counter/PIH did not follow invoice_counters
  received_by uuid NOT NULL FK users
  UNIQUE (tenant_id, device_id, counter), UNIQUE (tenant_id, invoice_number)
  UNIQUE (tenant_id, order_id) WHERE type = 'simplified'
  UNIQUE (tenant_id, original_invoice_id) WHERE type = 'credit_note'     (full refunds only in MVP)
  INDEX (tenant_id, branch_id, business_date)

invoice_counters                          (server mirror of each device's chain; no deleted_at)
  STD minus deleted_at
  device_id uuid NOT NULL FK devices, last_counter integer NOT NULL default 0
  last_hash text NOT NULL (default PIH), last_invoice_id uuid NULL FK invoices
  UNIQUE (tenant_id, device_id)

accounts                                  (chart of accounts; tenant-level)
  STD
  code text NOT NULL, name_ar, name_en text NOT NULL
  type text NOT NULL CHECK IN (asset,liability,equity,revenue,expense)
  parent_id uuid NULL FK accounts, is_postable boolean NOT NULL default true
  system_key text NULL     e.g. cash_on_hand, card_clearing, bank, sales_revenue, sales_discounts, vat_output,
                           vat_input, cash_over_short, opening_equity (the full list is owned by shared posting/chart-of-accounts)
  is_active boolean NOT NULL default true
  UNIQUE (tenant_id, code), UNIQUE (tenant_id, system_key) WHERE system_key IS NOT NULL

journal_entries                           append-only (corrections go in a reversing entry)
  STD, branch_id uuid NOT NULL FK branches
  entry_date date NOT NULL
  source_type text NOT NULL CHECK IN (sale,refund,cash_in,cash_out,shift_variance,expense,reversal)
  source_id uuid NOT NULL          invoice id / cash_movement id / shift id / expense id
  memo text NULL, total bigint NOT NULL (Σ debits), reverses_entry_id uuid NULL FK journal_entries
  UNIQUE (tenant_id, source_type, source_id)            idempotent posting
  INDEX (tenant_id, entry_date)

journal_lines                             append-only
  STD, entry_id uuid NOT NULL FK journal_entries ON DELETE CASCADE
  line_no integer NOT NULL, account_id uuid NOT NULL FK accounts
  debit bigint NOT NULL default 0, credit bigint NOT NULL default 0
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0))
  memo text NULL
  UNIQUE (entry_id, line_no), INDEX (tenant_id, account_id)
  (balance per entry is enforced by shared post() before insert, and tested)

expenses                                  branch-scoped, server-created (online-only in MVP)
  STD, branch_id
  expense_date date NOT NULL, account_id uuid NOT NULL FK accounts (an expense-type account = category)
  description text NOT NULL
  total bigint NOT NULL CHECK > 0, vat_amount bigint NOT NULL default 0, net_amount bigint NOT NULL   CHECK total = net_amount + vat_amount
  paid_from text NOT NULL CHECK IN (cash,bank)
  supplier_name text NULL, supplier_vat_number text NULL, reference text NULL
  created_by uuid NOT NULL FK users
  INDEX (tenant_id, expense_date)

sync_ops                                  idempotency log (no STD columns)
  device_id uuid NOT NULL FK devices, op_id uuid NOT NULL,  PRIMARY KEY (device_id, op_id)
  tenant_id uuid NOT NULL, entity text NOT NULL, action text NOT NULL
  status text NOT NULL CHECK IN (applied,stale,rejected)
  error_code text NULL, result jsonb NULL, client_ts timestamptz NOT NULL, received_at timestamptz NOT NULL default now()
  INDEX (tenant_id, received_at)
```

Not in MVP, but anticipated by the model: user↔branch memberships (`users.branch_id` covers MVP), per-branch menu overrides, `invoice_lines` (needed for partial refunds and the Phase 2 XML), subscriptions (`tenants.status` is ready for it).

---

## 3. API conventions

- Base path **`/api/v1`**. JSON only. camelCase keys. All money fields are **integer halalas** with no suffix. Timestamps are ISO-8601 UTC strings. Business dates are `YYYY-MM-DD`.
- **Validation**: every route declares zod `body`/`querystring`/`params`/`response` schemas via `fastify-type-provider-zod`. The schemas live in `@diyaf/shared/schemas` so the web app reuses them.
- **Tenancy**: `tenantId`, `branchId`, `deviceId` and `userId` come **only** from `request.auth`. Any such field in a body is ignored or must match (else `403 TENANT_MISMATCH`). Every query filters by `tenant_id = auth.tenantId`. Branch-scoped queries also filter by `branch_id = auth.branchId`, unless the user is owner/admin with `branchId = null`, in which case they pass `?branchId=` (MVP: the single branch).
- **Error envelope** (all non-2xx):
  ```ts
  { error: { code: ErrorCode; message: string; details?: unknown; requestId: string } }
  ErrorCode = 'VALIDATION_FAILED'(400) | 'UNAUTHENTICATED'(401) | 'TOKEN_EXPIRED'(401) | 'INVALID_CREDENTIALS'(401)
    | 'FORBIDDEN'(403) | 'TENANT_MISMATCH'(403) | 'DEVICE_REVOKED'(401) | 'NOT_FOUND'(404)
    | 'VERSION_CONFLICT'(409) | 'CONFLICT'(409) | 'RATE_LIMITED'(429) | 'INTERNAL'(500)
  ```
  zod errors → `VALIDATION_FAILED` with `details: issues[]` (path, message).
- **Pagination**: lists that grow (orders, invoices, journal, expenses, shifts) are keyset-paginated: `?limit=1..200 (default 50)&cursor=<opaque>` → `{ items: T[], nextCursor: string | null }`. Catalog and settings lists are unpaginated: `{ items: T[] }`.
- **CRUD pattern (M1)**: `GET /x`, `GET /x/:id`, `POST /x` (body may carry a client `id`; otherwise the server uses `newId()`), `PATCH /x/:id` (body must include `version`; on mismatch → `409 VERSION_CONFLICT`), `DELETE /x/:id` (soft delete). Every REF write bumps `change_seq` (§5.1).
- **Request id**: `x-request-id` is accepted or generated, and echoed in the response and envelope. Logs use pino.
- Same-origin deployment: Vite dev proxies `/api` and `/uploads` to `api:3000`, and nginx does the same in prod, so there is no CORS in the normal setup (`CORS_ORIGIN` is for exceptions only).

### 3.1 M0 endpoints
Shared types (in `schemas/auth.ts`):
```ts
type Role = 'owner'|'admin'|'manager'|'cashier'|'kitchen'
type Me = { id: string; tenantId: string; branchId: string|null; role: Role; nameAr: string; nameEn: string;
            email: string|null; deviceId: string|null; amr: 'pwd'|'pin';
            tenant: { id: string; nameAr: string; nameEn: string }; }
type TokenResponse = { accessToken: string; expiresIn: number /* seconds */; user: Me }
type DeviceDto = { id; branchId; code; name; type: 'pos'|'kds'; stationId: string|null; lastSeenAt: string|null; revokedAt: string|null; version: number }
```
| Method/path | Auth | Request | Response |
|---|---|---|---|
| `GET /health` | none | – | `200 { status:'ok', db:'ok'\|'down', version:string, time:string }` |
| `POST /auth/login` | none, rate-limited 10/min/IP | `{ email: string(email), password: string(min 8) }` | `200 TokenResponse` + `Set-Cookie: diyaf_rt=<opaque>; HttpOnly; Secure(prod); SameSite=Strict; Path=/api/v1/auth; Max-Age=30d`. `401 INVALID_CREDENTIALS` |
| `POST /auth/refresh` | `diyaf_rt` cookie | – | `200 TokenResponse` + rotated cookie. Reuse of a revoked token revokes the whole family → `401 UNAUTHENTICATED` |
| `POST /auth/logout` | cookie | – | `204`, revokes the family and clears the cookie |
| `GET /auth/me` | user JWT | – | `200 Me` |
| `POST /devices` | user JWT, amr=pwd, owner\|admin | `{ id?: uuid, name: string(1..60), type:'pos'\|'kds', branchId?: uuid, stationId?: uuid\|null }` | `201 { device: DeviceDto, deviceToken: string /* shown once */, invoiceChain: { lastCounter: 0, lastHash: DEFAULT_PIH } }` |
| `GET /devices` | owner\|admin pwd | – | `{ items: DeviceDto[] }` |
| `POST /devices/:id/revoke` | owner\|admin pwd | – | `200 DeviceDto` |
| `GET /device/me` | device token | – | `200 { device: DeviceDto, tenant: {id,nameAr,nameEn,vatNumber}, branch: {id,code,nameAr,nameEn}, invoiceChain: {lastCounter,lastHash} }` |
| `GET /device/staff` | device token | – | `200 { items: { id; nameAr; nameEn; role }[] }`: active users with a PIN whose `branchId` is null or equals the device branch. No hashes. Online staff tiles for M0; superseded by Dexie `users` from `/sync/pull` in M1.3 |
| `POST /auth/pin-login` | device token, rate-limited 10/min/device | `{ userId: uuid, pin: string /^\d{4,6}$/ }` | `200 TokenResponse` (amr 'pin', TTL 12h, no refresh). `401 INVALID_CREDENTIALS`. The user must be active, in the tenant, and have `branchId` null or equal to the device branch |

Device code assignment: next free `P##`/`K##` per tenant (`P01`, `P02`, …), in a transaction.
**Lost device storage** (cleared browser data or reinstall): register a **new** device with a new code, which starts a fresh chain, and revoke the old one. A code is never reused (decision #20).

### 3.2 Endpoint map M1–M4 (shapes are defined in their milestones; M1 in §3.3)
- **M1 catalog/admin** (owner|admin, amr=pwd): `GET|PATCH /settings` (tenant + current branch fields), CRUD `/stations`, `/categories`, `/items`, `/modifier-groups`, `/modifier-groups/:id/modifiers`, `PUT /items/:id/modifier-groups` (`{ groups: [{groupId, sortOrder}] }` replaces the set), CRUD `/areas`, `/tables`, `/users` (`pin` and `password` are write-only and hashed server-side), `/devices` (above), `POST /uploads` (multipart image ≤ 2 MB, jpeg/png/webp → `{ url }`, served from `/uploads/*`).
- **M1.3 sync**: `GET /sync/pull` (device token). See §5.
- **M2.3 sync**: `POST /sync/push` (device token). See §5.
- **M2/M3 orders**: `GET /orders/open` (device token, branch open/held/billed orders, full snapshot, used after reconnect), `GET /orders`, `GET /orders/:id`, `GET /invoices`, `GET /invoices/:id` (admin, paginated).
- **M3 KDS**: `GET /kds/stream` (device token, SSE; events `ticket`, `ticket_removed`, `kitchen_status`, plus a `: ping` comment every 20s), `GET /kds/tickets?stationId=` (snapshot), `POST /kds/tickets/:orderId/status` (user JWT, role kitchen|manager|admin|owner, `{ stationId: uuid|null, lineIds?: uuid[], status: 'preparing'|'ready' }`). Browsers' `EventSource` cannot send headers, so the web app reads SSE with `fetch` + `ReadableStream` (`lib/sse.ts`). Tokens never go in URLs. Fan-out uses an in-process event bus per branch (decision #22).
- **M3 shifts**: `GET /shifts`, `GET /shifts/:id` (incl. computed X/Z report). Opening and closing go through sync push.
- **M4**: `GET /accounts`; CRUD `/expenses` (owner|admin|manager pwd; posts `expense` on create, reversal on delete); reports `GET /reports/{sales-summary,sales-by-item,sales-by-category,payment-methods,vat-return,journal,trial-balance,profit-loss}?from=YYYY-MM-DD&to=YYYY-MM-DD`; `GET /dashboard/summary` (today, orders, average ticket, top items, 7-day trend).

### 3.3 M1 endpoints
All paths are under `/api/v1` except the static `/uploads/*`. Schema names are exports of `@diyaf/shared` (files `packages/shared/src/schemas/{common,errors,uploads,settings,catalog,floor,staff,sync}.ts`).
**BO** = back-office guard `app.requireRole('owner','admin')` (user JWT, `amr=pwd`). `list(X)` = `listSchema(X)` = `{ items: X[] }`. `:id` params use `idParamsSchema`.

#### 3.3.1 Rules that apply to every BO resource
1. **Tenancy**: `tenantId` comes only from `request.auth`. Unknown body keys (e.g. `tenantId`) are stripped by zod. Every referenced id in a body (`categoryId`, `stationId`, `groupId`, `areaId`, `branchId`) is checked with `assertOwned` → `404 NOT_FOUND`.
2. **Lists**: unpaginated `{ items }`. Live rows only (`deleted_at IS NULL`), **active and inactive** (the back office shows a badge; the POS filters `isActive`). Order `sort_order ASC, id ASC` (UUIDv7 ⇒ creation order). Users have no sort order: `id ASC`.
3. **GET /x/:id**: `404 NOT_FOUND` if missing, other tenant, soft-deleted, or (branch-scoped rows) outside a branch-bound actor's branch.
4. **POST**: `201` + DTO. Optional client `id` (else server `newId()`). If that id already exists in any tenant, live or deleted → `409 CONFLICT { reason:'id_exists' }`. Omitted optional fields take the DB default.
5. **PATCH**: `200` + DTO. `version` is required. `UPDATE … SET <given fields>, version = version + 1, change_seq = $seq WHERE id = $id AND tenant_id = $t AND deleted_at IS NULL AND version = $v`. Zero rows → re-select: missing → `404`, else `409 VERSION_CONFLICT { currentVersion }`. Omitted fields are untouched (Drizzle skips `undefined`); `null` clears a nullable field. A PATCH that changes nothing still bumps version/change_seq (simple, harmless).
6. **DELETE**: `204`, no body, no `version`. Soft delete: `deleted_at = now()`, `version + 1`, `change_seq = $seq`. Already deleted → `404`. Dependants are handled per resource (table in 3.3.3).
7. **change_seq (§5.1)**: every write transaction calls `nextChangeSeq(tx, tenantId)` **once, as its first statement**, and stamps that value on every REF row it inserts, updates or soft-deletes, including cascaded children, link rows, `tenants`/`branches` in `/settings`, and `users`. Calling it first also serialises writers per tenant, so dependant checks (e.g. "category has items") cannot race a concurrent insert. Auth bookkeeping (`users.last_login_at`, `devices.last_seen_at`, refresh tokens) does **not** bump. The `tenants` row gets `change_seq = $seq` only when its own fields change (settings), never from `nextChangeSeq` itself.
8. **Unique violations**: Postgres `23505` → `409 CONFLICT { reason:'duplicate', field }` (`users_email_uq` → `email`, `tables_tenant_branch_name_uq` → `name`).
9. **Image fields** (`imageUrl`, `logoUrl`): must match `uploadUrlSchema`, and the tenant segment must equal `auth.tenantId`, else `400 VALIDATION_FAILED` with details `[{ path:[field], message:'foreign_upload' }]`. File existence is not checked.
10. **Errors on every BO route** (not repeated below): `400 VALIDATION_FAILED`, `401 UNAUTHENTICATED | TOKEN_EXPIRED`, `403 FORBIDDEN` (device token, PIN session, or role not owner|admin). `error.details` shapes are typed in `schemas/errors.ts` (`VersionConflictDetails`, `ConflictDetails`, `ForbiddenDetails`, `UploadErrorDetails`); the UI translates by `reason`.

#### 3.3.2 Branch resolution (branch-scoped endpoints)
`lib/scope.ts: resolveBranchId(tx, auth: UserAuth, requested?: string): Promise<string>`:
- `auth.branchId` set: `requested` must be absent or equal, else `403 FORBIDDEN { reason:'branch_scope' }`. Returns `auth.branchId`.
- `auth.branchId` null (tenant-wide owner/admin): `requested` given → `assertOwned(branches)` → it; absent → the tenant's **default branch** = oldest live, active branch (`ORDER BY created_at, id LIMIT 1`); none → `404 NOT_FOUND`. (`createDevice` should switch to this helper.)

Used by `/settings` (`?branchId=`), `GET /areas` / `GET /tables` (`?branchId=`), `POST /areas` (body `branchId`). `POST /tables` takes the branch from its area. For `:id` routes on areas/tables the row's own `branch_id` is used, and a branch-bound actor gets `404` for other branches. The MVP UI never sends `branchId` (single branch); the API is still multi-branch correct.

#### 3.3.3 Endpoints
Only errors beyond rule 10 are listed. 404 = `NOT_FOUND`, VC = `409 VERSION_CONFLICT`, dup/ids/dep/last = `409 CONFLICT` with reason `duplicate`/`id_exists`/`has_dependants`/`last_owner`.

**Settings** (tenant + resolved branch)
| Method/path | Auth | Request | Response | Errors |
|---|---|---|---|---|
| `GET /settings?branchId=` | BO | query `branchQuerySchema` | `200 settingsDtoSchema` | 404 (branch), 403 `branch_scope` |
| `PATCH /settings?branchId=` | BO; the `tenant` section additionally needs `auth.branchId = null` (else 403 `tenant_settings`) | query `branchQuerySchema`, body `updateSettingsBodySchema` | `200 settingsDtoSchema` | VC `{ currentVersion, section }`, 404, 403 `branch_scope`, 400 `foreign_upload` |

Versioning: each section carries the `version` of its own row (`tenant.version`, `branch.version`). One transaction, one `change_seq`: update `tenants` (`version+1`, `change_seq`) and/or `branches` the same way, each guarded by its version. If either is stale, roll back everything and return 409 with `section`. Editable: tenant `nameAr, nameEn, vatNumber` (change, not clear), `crNumber, logoUrl, receiptFooterAr/En, discountApprovalBp` (0..10000); branch `nameAr, nameEn, street, buildingNo (4 digits), district, city, postalCode (5 digits), additionalNo (4 digits), phone`. Not editable: `slug, status, timezone, currency, branch.code, branch.isActive`.

**Kitchen stations**
| Method/path | Request | Response | Errors |
|---|---|---|---|
| `GET /stations` | – | `200 list(stationDtoSchema)` | |
| `GET /stations/:id` | – | `200 stationDtoSchema` | 404 |
| `POST /stations` | `createStationBodySchema` | `201 stationDtoSchema` | ids |
| `PATCH /stations/:id` | `updateStationBodySchema` | `200 stationDtoSchema` | 404, VC |
| `DELETE /stations/:id` | – | `204` | 404, dep `{ items, devices }` (live items with this station; live, non-revoked devices with this station) |

**Categories**
| Method/path | Request | Response | Errors |
|---|---|---|---|
| `GET /categories` | – | `200 list(categoryDtoSchema)` | |
| `GET /categories/:id` | – | `200 categoryDtoSchema` | 404 |
| `POST /categories` | `createCategoryBodySchema` | `201 categoryDtoSchema` | ids, 400 `foreign_upload` |
| `PATCH /categories/:id` | `updateCategoryBodySchema` | `200 categoryDtoSchema` | 404, VC, 400 `foreign_upload` |
| `DELETE /categories/:id` | – | `204` | 404, dep `{ items }` (live items, active or not) |

**Items** (responses embed links: `itemAdminDtoSchema` = `ItemDto + modifierGroups: { groupId, sortOrder }[]`)
| Method/path | Request | Response | Errors |
|---|---|---|---|
| `GET /items?categoryId=` | query `itemsQuerySchema` (plain filter; an unknown id yields `[]`) | `200 list(itemAdminDtoSchema)` | |
| `GET /items/:id` | – | `200 itemAdminDtoSchema` | 404 |
| `POST /items` | `createItemBodySchema` | `201 itemAdminDtoSchema` (`modifierGroups: []`) | 404 (`categoryId`/`stationId`), ids, 400 `foreign_upload` |
| `PATCH /items/:id` | `updateItemBodySchema` | `200 itemAdminDtoSchema` | 404, VC, 400 `foreign_upload` |
| `DELETE /items/:id` | – | `204`; **cascade**: its live `item_modifier_groups` rows are soft-deleted with the same `change_seq` | 404 |
| `PUT /items/:id/modifier-groups` | `setItemModifierGroupsBodySchema` | `200 itemAdminDtoSchema` | 404 (item or any `groupId`) |

`price` is VAT-inclusive halalas (≤ `MAX_MENU_PRICE`). `vatRateBp` is read-only in M1 (DB default 1500). `PUT …/modifier-groups` replaces the set, last write wins, no `version`, and does not bump the item's version. Algorithm (one transaction): load the item's live links; links whose `groupId` is not in the body → soft-delete; links in both with a different `sortOrder` → update (`version+1`); new `groupId`s → insert (`newId()`); unchanged links are untouched. Every touched row gets the `change_seq`. Re-linking a group reuses nothing from a deleted link (insert a new row; the unique index is partial on live rows).

**Modifier groups and modifiers** (group responses embed children: `modifierGroupAdminDtoSchema` = `ModifierGroupDto + modifiers: ModifierDto[]` (live, incl. inactive, ordered) `+ itemCount` (live linked items))
| Method/path | Request | Response | Errors |
|---|---|---|---|
| `GET /modifier-groups` | – | `200 list(modifierGroupAdminDtoSchema)` | |
| `GET /modifier-groups/:id` | – | `200 modifierGroupAdminDtoSchema` | 404 |
| `POST /modifier-groups` | `createModifierGroupBodySchema` | `201 modifierGroupAdminDtoSchema` (`modifiers: []`, `itemCount: 0`) | ids |
| `PATCH /modifier-groups/:id` | `updateModifierGroupBodySchema` | `200 modifierGroupAdminDtoSchema` | 404, VC, 400 when `modifierGroupSelectionIssue(merged row)` ≠ null (details `[{ path:['maxSelect'], message:<issue> }]`) |
| `DELETE /modifier-groups/:id` | – | `204`; **cascade**: its live modifiers and its live item links are soft-deleted with the same `change_seq` | 404 |
| `GET /modifier-groups/:id/modifiers` | – | `200 list(modifierDtoSchema)` | 404 (group) |
| `POST /modifier-groups/:id/modifiers` | `createModifierBodySchema` (`groupId` from the path) | `201 modifierDtoSchema` | 404 (group), ids |
| `PATCH /modifiers/:id` | `updateModifierBodySchema` | `200 modifierDtoSchema` | 404, VC |
| `DELETE /modifiers/:id` | – | `204` | 404 |

Selection rules (`modifierGroupSelectionIssue`): `maxSelect ≥ 1`, `minSelect ≤ maxSelect`, `single ⇒ maxSelect = 1` (so `minSelect` 0 = optional, 1 = required). Modifier writes do not bump the group's version. `isDefault` is not enforced unique: in a `single` group the POS preselects the first default by `(sortOrder, id)`. `priceDelta` is VAT-inclusive halalas ≥ 0.

**Areas and tables** (branch-scoped, §3.3.2)
| Method/path | Request | Response | Errors |
|---|---|---|---|
| `GET /areas?branchId=` | query `areasQuerySchema` | `200 list(areaDtoSchema)` | 404 (branch), 403 `branch_scope` |
| `GET /areas/:id` | – | `200 areaDtoSchema` | 404 |
| `POST /areas` | `createAreaBodySchema` | `201 areaDtoSchema` | 404 (branch), 403 `branch_scope`, ids |
| `PATCH /areas/:id` | `updateAreaBodySchema` | `200 areaDtoSchema` | 404, VC |
| `DELETE /areas/:id` | – | `204` | 404, dep `{ tables }` (live tables, active or not) |
| `GET /tables?branchId=&areaId=` | query `tablesQuerySchema` | `200 list(tableDtoSchema)` | 404 (branch), 403 `branch_scope` |
| `GET /tables/:id` | – | `200 tableDtoSchema` | 404 |
| `POST /tables` | `createTableBodySchema` (branch = the area's branch; a branch-bound actor's area must be in their branch, else 404) | `201 tableDtoSchema` | 404 (area), dup `name`, ids |
| `PATCH /tables/:id` | `updateTableBodySchema` | `200 tableDtoSchema` | 404, VC, dup `name`, 400 `[{ path:['areaId'], message:'area_other_branch' }]` |
| `DELETE /tables/:id` | – | `204` | 404 (M2 adds dep when the table has an open order) |

**Staff** (`staffAdminDtoSchema`: no hashes; `hasPassword`, `hasPin` flags)
| Method/path | Request | Response | Errors |
|---|---|---|---|
| `GET /users` | – | `200 list(staffAdminDtoSchema)` | |
| `GET /users/:id` | – | `200 staffAdminDtoSchema` | 404 |
| `POST /users` | `createUserBodySchema` | `201 staffAdminDtoSchema` | 403 `role_hierarchy`/`branch_scope`, 404 (branch), dup `email`, ids |
| `PATCH /users/:id` | `updateUserBodySchema` | `200 staffAdminDtoSchema` | 404, VC, 403 `self_change`/`role_hierarchy`/`branch_scope`, dup `email`, last, 400 `staffRuleIssues(merged)` |
| `DELETE /users/:id` | – | `204` | 404, 403 `self_change`/`role_hierarchy`, last |

**Staff rules**
- **Credentials per role** (`STAFF_CREDENTIAL_RULES`, `staffRuleIssues`): owner, admin → email + password **required**, PIN optional. manager → PIN **required**, email + password optional (both or neither; needed for M4 reports/expenses). cashier, kitchen → PIN **required**, email/password **forbidden**. owner → `branchId` must be null.
- **Merged-state check on PATCH**: the server merges stored state with the patch (`hasEmail`, `hasPassword` from the hashes, `hasPin`) and runs `staffRuleIssues` → `400`. When `role` changes to cashier/kitchen, the server first clears `email` and `password_hash` itself (sending `email`/`password` in that same body is still a 400). `email: null` clears both email and password hash. `pin: null` clears the PIN. Write-only fields: omit to keep, never send `''`.
- **Hashing**: `password` bcryptjs cost 12, `pin` cost 10 (existing `lib/passwords.ts`). Email stored as the normalised (trimmed, lower-case) value from `emailSchema`.
- **Hierarchy**: an **owner** may create, edit and delete anyone. An **admin** may create/edit/delete only manager, cashier, kitchen users, may not set `role` to owner/admin, and may not touch other owner/admin users → `403 role_hierarchy`. An admin may edit **their own** names, email, password and PIN.
- **Self-protection**: nobody may delete themselves, set their own `isActive` to false, or change their own `role` or `branchId` → `403 self_change`.
- **Last owner**: any delete, deactivation or role change that would leave the tenant with zero live, active owners → `409 last_owner` (defence in depth; self-protection already prevents the common case).
- **Branch scope**: a branch-bound admin lists and manages only users with `branchId` = their branch, and can only create users in it. A tenant-wide actor may set `branchId` null or any owned branch. `branchId` omitted on create → the actor's `branchId`.
- **Email uniqueness**: global across tenants among live users (decision #14), compared lower-cased → `409 duplicate email`. This reveals that an email exists elsewhere to an owner/admin; accepted. Deleting a user frees the email.
- **Session effects**: changing a user's password, role, `isActive`, `branchId`, or deleting them revokes all their refresh tokens (`revoked_at = now()`). Access JWTs expire within 15 min (accepted). Deleted/inactive users disappear from devices on the next pull (tombstone / `isActive=false`). Soft-deleted users stay valid FK targets for orders, shifts and payments.

**Uploads**
| Method/path | Auth | Request | Response | Errors |
|---|---|---|---|---|
| `POST /uploads` | BO | `multipart/form-data`, exactly one file part named `file` (`UPLOAD_FIELD_NAME`), no other fields | `201 uploadResponseSchema` `{ url: '/uploads/<tenantId>/<uuid>.<ext>' }` | `400 VALIDATION_FAILED` with `UploadErrorDetails`: `missing_file`, `too_large { maxBytes }` (map `@fastify/multipart`'s 413 file-size error to this), `unsupported_type` |
| `GET /uploads/*` | **none** | – | the file | 404 |

- **Storage**: local disk at env `UPLOAD_DIR` (host default `./data/uploads`, gitignored; in compose `/data/uploads` on a named volume `uploads`). Path `<UPLOAD_DIR>/<tenantId>/<crypto.randomUUID()>.<ext>`, written with `flag:'wx'` after `mkdir -p`. Tenant folders make per-tenant export/cleanup trivial. Railway/S3 later only changes the storage adapter, not the URL contract.
- **Validation**: `@fastify/multipart` with `limits: { fileSize: UPLOAD_MAX_BYTES, files: 1, fields: 0 }`; read to a buffer; the type comes from **magic bytes only** (JPEG `FF D8 FF`; PNG `89 50 4E 47 0D 0A 1A 0A`; WebP `RIFF` at 0 and `WEBP` at 8), never from the client mimetype or filename. Extension `jpg|png|webp` from the sniffed type.
- **No resize/convert** in the MVP. The back office shows "JPEG/PNG/WebP, max 2 MB" and uses `UPLOAD_ACCEPT`. Orphaned files (replaced images) are not garbage-collected in the MVP.
- **Serving**: `@fastify/static` with `root: UPLOAD_DIR`, `prefix: '/uploads/'` (outside `/api/v1`), `list: false`, dotfiles denied, headers `Cache-Control: public, max-age=31536000, immutable` (a new image always gets a new name) and `X-Content-Type-Options: nosniff`. Vite (dev) and nginx (prod) already proxy `/uploads`, and the service worker caches it `CacheFirst` (§10), so images work offline once seen.
- **Why no auth**: `<img>` tags cannot send an `Authorization` header (and tokens never go in URLs). The content is public by nature: menu photos and the logo that is printed on every receipt. Names are random UUIDv4 (122 random bits), so files can't be enumerated. Rule: nothing sensitive goes through `/uploads` (future expense receipts need a separate authenticated route).
- **Demo seed images (M1.4)**: source files live in the repo at `apps/api/src/seed/assets/menu/<slug>.webp` (pre-resized: 600×600 centre crop, webp q≈75, ≤ 100 KB each), with credits (photo, author, source URL, license) in `apps/api/src/seed/assets/menu/CREDITS.md`. The seed copies each to `<UPLOAD_DIR>/<tenantId>/seed-<slug>.webp` (`hash8` = first 8 hex of the file's sha256; copied on every run, so re-seeding is idempotent and repairs a wiped volume; stale files of an older hash are removed; a changed image gets a new URL, which defeats the immutable cache) and stores `imageUrl = '/uploads/<tenantId>/seed-<slug>.webp'`. Resolve the asset folder from `import.meta.url` of the seed module. The prod image must ship `src/seed/assets` if the seed runs there (M5).
- **Env**: M1 adds **no new keys**. `UPLOAD_DIR` and `UPLOAD_MAX_BYTES` already exist in `.env.example` and `env.ts`. devops adds the `uploads` named volume to the `api` service in compose and `data/` to `.gitignore`.

**Sync pull (M1.3a)**
| Method/path | Auth | Request | Response | Errors |
|---|---|---|---|---|
| `GET /sync/pull?cursor=` | device token (`requireDevice`) | query `pullQuerySchema` | `200 pullResponseSchema` | `401 UNAUTHENTICATED`/`DEVICE_REVOKED`, `403 FORBIDDEN` (user token) |

Algorithm and scoping: see §5.2. DTOs: `tenantDtoSchema`, `branchDtoSchema`, `deviceDtoSchema`, `staffDtoSchema`, `stationDtoSchema`, `categoryDtoSchema`, `itemDtoSchema` (flat, no embedded links), `modifierGroupDtoSchema` (flat), `modifierDtoSchema`, `itemModifierGroupDtoSchema`, `areaDtoSchema`, `tableDtoSchema`. `GET /device/staff` (M0) stays for compatibility; the POS switches to the Dexie `users` store after M1.3.

**Devices**: unchanged from §3.1 (`POST /devices`, `GET /devices`, `POST /devices/:id/revoke`). Station `DELETE` checks devices (above).

---

## 4. Auth

| Credential | What | Lifetime | Storage on client |
|---|---|---|---|
| Access JWT (password) | HS256, `@fastify/jwt` | 15 min | memory (Zustand); renewed via `/auth/refresh` on load and on 401 `TOKEN_EXPIRED` |
| Refresh token | opaque 32 random bytes base64url, stored as sha256 in `refresh_tokens`, rotated on every use, family reuse detection | 30 days | HttpOnly cookie `diyaf_rt`, path `/api/v1/auth` |
| Access JWT (PIN) | HS256 | 12 h, no refresh (re-enter PIN) | memory |
| Device token | opaque `dvt_` + 32 random bytes base64url, stored as sha256 hex in `devices.token_hash`; long-lived, revoked via `revoked_at` | until revoked | IndexedDB `meta` |

- **JWT claims**: `sub` (user id), `tid` (tenant_id), `bid` (branch_id \| null), `role`, `did` (device_id \| null), `amr` ('pwd'\|'pin'), `iat`, `exp`. These are exposed in code as `request.auth = { kind:'user', tenantId, branchId, userId, role, deviceId, amr }`.
- **Device auth**: `Authorization: Bearer dvt_…`. The auth plugin sees the `dvt_` prefix, looks up `sha256(token)` (indexed), and rejects revoked tokens with `401 DEVICE_REVOKED`. It sets `request.auth = { kind:'device', tenantId, branchId, deviceId, deviceType }` and throttles `last_seen_at` updates to once per minute. Device auth is used for sync, the stream, `/device/me` and `/auth/pin-login`. **Sync is authenticated by the device, not the user**, so orders taken offline still push after a PIN session expires. User attribution travels in the payloads (`createdBy`, `receivedBy`, `approvedBy`) and the server validates it (same tenant, branch null or equal, active).
- **Authorization**: back-office routes require `kind:'user'`, `amr:'pwd'` and role owner|admin (reports and expenses also allow manager). A PIN JWT can never reach back-office routes.
- **Hashing**: **bcryptjs** (pure JS, so no native build on alpine and it also runs in the browser). Passwords use cost 12. PINs use cost 10, because tablets verify them offline in JS.
- **Offline PIN login**: `/sync/pull` delivers `users[]` with `pinHash` for staff in the device's branch (never `passwordHash`/email). The POS shows staff tiles, the user taps their name and enters the PIN, and `bcrypt.compare` runs locally. The UI locks for 30 s after 5 failures. If online, the client also calls `/auth/pin-login` in the background to get a user JWT for online-only actions (KDS bump).
  **Threat trade-off (accepted)**: a 4–6 digit PIN hash on a device can be brute-forced offline by anyone with devtools access to that device (seconds for 4 digits, hours for 6). So a PIN is an *identity convenience on a trusted, registered device*, not a security boundary. Mitigations: hashes go only to authenticated devices, scoped to their branch; PIN sessions can't access the back office or any password-gated API; a device can be revoked; PINs are distinct from passwords. Manager approvals (discount above threshold, refunds) use the same local check and record `approvedBy`.
- `JWT_SECRET` ≥ 32 chars. Rotating it logs everyone out but leaves device tokens valid.

---

## 5. Sync contract

### 5.1 Change sequence (pull cursor)
- `tenants.sync_seq` is a per-tenant counter. Every transaction that writes REF rows first runs `UPDATE tenants SET sync_seq = sync_seq + 1 WHERE id = $tid RETURNING sync_seq` (`db/change-seq.ts: nextChangeSeq(tx, tenantId)`), then sets `change_seq` on every REF row it inserts, updates or soft-deletes, using that value.
- The row lock serializes REF writers per tenant, so **sequence order = commit order**, and a reader can never skip a value that commits later. REF writes are low-volume admin actions, so the lock is cheap.
- Pull runs in one `REPEATABLE READ READ ONLY` transaction. It reads `tenants.sync_seq` as `upTo`, then selects each entity `WHERE tenant_id = $t AND change_seq > $since` (branch-scoped entities also `AND branch_id = device.branch_id`).

### 5.2 `GET /api/v1/sync/pull?cursor=<string>` (device token)
- `cursor`: opaque to clients. Format `v1:<seq>`. Absent or `v1:0` means a full pull. Unknown prefix → full pull with `reset: true`.
```ts
type PullResponse = {
  cursor: string;                // 'v1:<upTo>'; store it only after the local Dexie transaction commits
  reset: boolean;                // true → client clears all REF stores before applying
  serverTime: string;
  entities: {                    // live rows changed since cursor (deleted_at IS NULL); camelCase DTOs of the columns in §2.2
    tenant: TenantDto[];         // 0 or 1 row (drops sync_seq)
    branches: BranchDto[];       // the device's branch only
    devices: DeviceDto[];        // the device's own row
    users: StaffDto[];           // {id, branchId, nameAr, nameEn, role, pinHash, isActive, version}; branch null or = device branch
    stations, categories, items, modifierGroups, modifiers, itemModifierGroups, areas, tables: Dto[];
  };
  tombstones: { [K in keyof PullResponse['entities']]?: string[] };   // ids soft-deleted with change_seq > since (or user moved out of branch)
};
```
The zod contract is `pullResponseSchema` in `schemas/sync.ts` (M1.0). Exact server rules (M1.3a):
- **Cursor**: `^v1:(\d+)$` → `since`. Absent, malformed or another prefix → `since = 0`.
- In one `REPEATABLE READ READ ONLY` transaction: `upTo = tenants.sync_seq`. If `since = 0` **or `since > upTo`** (the DB was wiped/re-seeded under the device) → `reset: true`: a full snapshot of every live row in scope **with no `change_seq` filter** (seeded rows and the tenant row may have `change_seq = 0`), and empty `tombstones`. Otherwise `reset: false`: live rows with `change_seq > since` go to `entities`; rows with `deleted_at IS NOT NULL AND change_seq > since` go to `tombstones` (soft-delete bumps `change_seq`, so no timestamp comparison is needed).
- **Scope**: `tenant` = the tenant row (incremental: only if `tenants.change_seq > since`); `branches` = the device's branch; `devices` = the device's own row; `users` = live users with `branch_id IS NULL OR branch_id = device.branch_id` (inactive included, no email/password hash). `tombstones.users` also lists users with `change_seq > since` whose `branch_id` is now another branch (the device may have had them). `areas`/`tables` (and their tombstones) are filtered by the device's branch. Catalog entities are tenant-wide. Inactive rows are entities, not tombstones.
- Response `cursor = 'v1:' + upTo`, `serverTime = now()` ISO. Arrays are unordered.
- No paging in MVP (menus are small). If needed later, keyset on `(change_seq, id)` + `hasMore`, with no client contract change beyond the extra field.
- The client pulls on app start, on reconnect, every 60 s while online, and after its own push.

### 5.3 `POST /api/v1/sync/push` (device token)
```ts
type SyncOp = {
  opId: string;                  // UUIDv7, created with the outbox row
  entity: 'shift' | 'cash_movement' | 'order';
  action: 'open' | 'close'                      // shift
        | 'create'                              // cash_movement
        | 'upsert' | 'settle' | 'refund';       // order
  payload: unknown;              // validated per (entity, action) by a zod discriminated union in schemas/sync.ts
  clientTs: string;              // ISO, device clock when the op was created
};
type PushRequest  = { deviceId: string; ops: SyncOp[] };        // 1..50 ops, ≤ 1 MB; deviceId must equal auth.deviceId
type OpResult = {
  opId: string;
  status: 'applied' | 'duplicate' | 'stale' | 'rejected' | 'not_processed';
  error?: { code: string; message: string };    // when rejected
  serverVersion?: number;                       // when stale
};
type PushResponse = { results: OpResult[]; serverTime: string };
```
**Payloads** (all ids client-generated; tenant/branch/device are taken from the token):
| entity.action | payload |
|---|---|
| `shift.open` | `{ id, businessDate, openedBy, openedAt, openingFloat }` |
| `shift.close` | `{ id, closedBy, closedAt, expectedCash, countedCash, variance, zSummary, version }` → server posts `shift_variance` if ≠ 0 |
| `cash_movement.create` | `{ id, shiftId, userId, type, amount, reason, businessDate, createdAt }` → posts `cash_in`/`cash_out` |
| `order.upsert` | full aggregate `{ order: OrderDto, lines: (OrderLineDto & { modifiers: OrderLineModifierDto[] })[] }`, including `version`. Used for create/edit/send/hold/bill/cancel (status `open`/`held`/`billed`/`cancelled`) |
| `order.settle` | `{ order (status 'paid', full aggregate as above), payments: PaymentDto[] (kind 'payment'), invoice: InvoiceDto (type 'simplified') }` → applied atomically, posts `sale` |
| `order.refund` | `{ orderId, orderVersion, invoice: InvoiceDto (credit_note), payments: PaymentDto[] (kind 'refund'), approvedBy }` → order status `refunded`, posts `refund` |

**Server algorithm**, ops processed sequentially in array order:
1. Look up `sync_ops (device_id, op_id)`. If found → return `duplicate` (for an earlier `rejected`, return `rejected` again with the same error).
2. Validate the payload (zod) and ownership (`assertOwned` for itemId, tableId, userIds, shiftId, …). On failure → in a separate small transaction, insert `sync_ops(status 'rejected')` and return `rejected`.
3. In **one DB transaction**: apply the op, run server posting (M4), insert `sync_ops(status 'applied'|'stale')`, then emit SSE events after commit.
4. **Versioning** for `order.upsert`: apply only if `payload.order.version > stored.version`, else `stale` (the client treats it as success). Lines missing from the snapshot are soft-deleted. `kitchen_status` and `preparing_at`/`ready_at` are **server-owned**: an upsert sets `kitchen_status` only on the transition `pending → new` (line `sentAt` present) and never otherwise.
5. **Invoices**: always accepted (fiscal documents are never rejected for chain issues). The server compares with `invoice_counters`: if `counter ≠ last_counter + 1` or `previous_hash ≠ last_hash`, set `chain_ok = false`. It then advances the counter to `max(last_counter, counter)` and records `last_hash`.
6. On an unexpected/transient error (DB down, deadlock), stop. That op and all later ones return `not_processed`, and the client retries the batch later.

**Ordering guarantees**: the client pushes outbox ops in creation order (UUIDv7 `opId` order), with **one push in flight per device** (Web Locks API `navigator.locks.request('diyaf-push')`). It removes an outbox row only on `applied | duplicate | stale`. It moves a `rejected` row to an `outboxFailed` store that the UI shows (pending/failed counter). The server applies within a batch in order. Across devices there is no ordering, because each device owns its own rows. In MVP an order is editable only on the device that created it.

**Dexie (M1.3/M2.3 own the full schema), minimum requirements**: REF stores mirror the `entities` keys (the `tables` store keeps that name, but code accesses it as `db.diningTables`, a getter for `db.table('tables')`, because Dexie reserves `db.tables` for its list of all stores); DEV stores are `shifts, cashMovements, orders, orderLines, payments, invoices`; plus `outbox` (`opId` PK, entity, action, payload, clientTs, attempts, lastError) and `outboxFailed`; plus `meta` (`deviceToken`, `device`, `pullCursor`, `invoiceChain {lastCounter, lastHash}`, `ticketSeq`). A sale writes order + payments + invoice + `invoiceChain` + outbox row in **one Dexie transaction**.

---

## 6. `@diyaf/shared` public API (M0.5 contract)

```ts
// constants.ts
export const VAT_RATE_BP = 1500;
export const ROLES = ['owner','admin','manager','cashier','kitchen'] as const;  export type Role = typeof ROLES[number];
export const DEVICE_TYPES = ['pos','kds'] as const;                             export type DeviceType = typeof DEVICE_TYPES[number];
export const ORDER_TYPES = ['dine_in','takeaway','delivery'] as const;
export const ORDER_STATUSES = ['open','held','billed','paid','cancelled','refunded'] as const;
export const KITCHEN_STATUSES = ['pending','new','preparing','ready'] as const;
export const PAYMENT_METHODS = ['cash','card'] as const;
export const INVOICE_TYPES = ['simplified','credit_note'] as const;
export const DEFAULT_PIH = 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ=='; // base64(hex(sha256('0')))

// money/index.ts
export type Halalas = number;                          // safe integer; plain alias, not branded
export const HALALAS_PER_SAR = 100;
export function sar(amount: number | string): Halalas; // sar(12.5) → 1250, sar('7.05') → 705; parses via string (no float multiply); throws RangeError on >2 decimals, NaN or unsafe values
export function isHalalas(v: unknown): v is Halalas;   // Number.isSafeInteger
export function assertHalalas(v: number, label?: string): asserts v is Halalas;
export function formatHalalas(h: Halalas, opts?: { locale?: 'ar' | 'en'; currency?: boolean; digits?: 'latn' | 'arab' }): string;
    // always 2 decimals with thousands separators; defaults { locale:'ar', currency:false, digits:'latn' }
    // currency:true → '1,250.00 ر.س' (ar) / 'SAR 1,250.00' (en); negatives shown with a leading '-'
export function parseSarToHalalas(input: string): Halalas | null;  // accepts '12', '12.5', '12.50', '1,250.00', Arabic-Indic digits and '٫'; null if invalid or > 2 decimals
export function roundHalfUpDiv(numerator: number, denominator: number): number;  // integer division, half away from zero; denominator > 0
export function percentOf(amount: Halalas, rateBp: number): Halalas;            // roundHalfUpDiv(amount * rateBp, 10000)
export function allocateProportionally(total: Halalas, weights: Halalas[]): Halalas[]; // largest remainder; Σ = total exactly; ties → lower index; all-zero weights → equal split

// vat/index.ts
export type VatSplit = { gross: Halalas; net: Halalas; vat: Halalas };   // invariant gross = net + vat
export function splitVatInclusive(grossHalalas: Halalas, rateBp: number = VAT_RATE_BP): VatSplit;
    // vat = roundHalfUpDiv(gross * rateBp, 10000 + rateBp); net = gross − vat. Applied PER LINE, then summed.
export function vatOnNet(netHalalas: Halalas, rateBp: number = VAT_RATE_BP): Halalas;   // roundHalfUpDiv(net * rateBp, 10000) (expenses)
export function sumVatSplits(splits: VatSplit[]): VatSplit;

// id/index.ts
export function newId(): string;           // UUIDv7, lowercase canonical form. Uses crypto.getRandomValues (works in insecure contexts), monotonic within a ms
export function isUuid(v: string): boolean;
export function idTimestamp(id: string): number;  // epoch ms encoded in a v7 id
```
Hashing in shared (M2.1) must use `@noble/hashes/sha2` (synchronous, pure JS). `crypto.subtle` is unavailable on non-HTTPS origins and is async.

---

## 7. Environment and ports

| Var | Used by | Example / default |
|---|---|---|
| `NODE_ENV` | api | `development` |
| `DATABASE_URL` | api | `postgres://diyaf:diyaf@postgres:5432/diyaf` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | postgres | `diyaf` / `diyaf` / `diyaf` |
| `API_HOST` / `API_PORT` | api | `0.0.0.0` / `3000` |
| `JWT_SECRET` | api | ≥ 32 random chars (required) |
| `ACCESS_TOKEN_TTL` / `PIN_TOKEN_TTL` / `REFRESH_TOKEN_TTL_DAYS` | api | `15m` / `12h` / `30` |
| `COOKIE_SECURE` | api | `false` dev, `true` prod |
| `TRUST_PROXY` | api | `false` (default/compose), `loopback` for host dev behind the Vite proxy (`xfwd`), the proxy hop count or CIDR behind Caddy/nginx in prod. Never `true` on a directly exposed port: a forged `X-Forwarded-For` would bypass rate limits |
| `TEST_DATABASE_URL` | api tests | base URL; each run creates and drops its own `<db>_<pid>_<rand>_test` |
| `CORS_ORIGIN` | api | empty (same-origin) |
| `LOG_LEVEL` | api | `info` |
| `RUN_MIGRATIONS` | api | `true` in prod container (migrate on boot) |
| `UPLOAD_DIR` / `UPLOAD_MAX_BYTES` | api | `/data/uploads` (docker volume) / `2097152` |
| `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` | seed | `owner@diyaf.demo` / `Diyaf@2026` |
| `SEED_CASHIER_PIN` / `SEED_KITCHEN_PIN` | seed | `1234` / `5678` |
| `VITE_API_BASE` | web | `/api/v1` |
| `VITE_PROXY_TARGET` | web (dev) | `http://api:3000` (`http://localhost:3000` outside docker) |
| `WEB_PORT` | web | `5173` |

Ports: postgres **5432**, api **3000**, web **5173**.

---

## 8. Accounting posting rules (in `packages/shared/src/posting`)
Pure function `post(event) -> JournalEntryDraft` that throws if the entry is unbalanced. Events: `sale` (per simplified invoice, split by payment method), `refund` (per credit note), `cash_in`, `cash_out`, `shift_variance`, `expense`, `reversal`. Accounts are referenced by `system_key`. The server runs posting inside the sync/expense transaction. The client never posts. `journal_entries UNIQUE(tenant_id, source_type, source_id)` makes posting idempotent.

## 9. ZATCA
- Phase 1 QR: TLV (tags 1–5) in `packages/shared/src/zatca/qr.ts`, tested against known vectors. Tag 3 is `issued_at` in ISO-8601. Tags 4 and 5 are `total` and `vat_total` formatted as `'123.45'`.
- Hash: SHA-256 of the canonical invoice payload (`hash_scheme 'json-v1'`, defined in M2.1), PIH chained per device, first PIH = `DEFAULT_PIH`. Counter (ICV) and chain live on the device. The server mirrors them in `invoice_counters` and flags breaks (`chain_ok`).

## 10. Offline shell
Workbox `generateSW` via vite-plugin-pwa (`apps/web/vite.config.ts`, `registerType: 'autoUpdate'`):
- **Precache** the app shell (js, css, html, svg, png, webmanifest), including the self-hosted Tajawal `woff2` files, so the app boots offline after the first load. Outdated caches are cleaned up.
- **`navigateFallback: '/index.html'`**, with `/api` and `/uploads` in the denylist.
- **Runtime `CacheFirst` for same-origin `/uploads/*`**: cache `diyaf-images`, expiration plugin with `maxEntries: 200` (60-day max age, purge on quota error), only `200` responses cached. This is safe because upload names are immutable (a new image gets a new name).
- **No service-worker route for `/api`**: API requests, including the fetch-based SSE stream in M3, bypass the service worker entirely (no `respondWith`), so the browser handles them natively and nothing is ever cached (decision #42).
- **Image warm-up**: after each successful pull, the app warms the `diyaf-images` cache with the item and category images (`apps/web/src/sync/image-cache.ts`), so the menu shows its pictures offline.

Service workers require a **secure context** (HTTPS or `localhost`), which matters for the tablet demo (see the open question in the M0 report).

---

## Decision log
| # | Date | Decision | Why |
|---|---|---|---|
| 1 | 2026-11-19 | React+Fastify+Postgres monorepo | Full ownership, one language, easy to grow into the full product |
| 2 | 2026-11-19 | Multi-tenant schema from day 1, single-branch UI | Target is SaaS with subscriptions and multi-branch; avoid a rewrite |
| 3 | 2026-11-19 | Arabic-first RTL + English | KSA market and staff |
| 4 | 2026-11-19 | Docker compose locally, Railway later | Demo locally first |
| 5 | 2026-11-19 | ZATCA Phase 1 QR + Phase-2-ready fields | Compliant demo without weeks of Fatoora work |
| 6 | 2026-11-19 | Auto double-entry journal + VAT reports | "Minimal accounting" that is real accounting |
| 7 | 2026-11-19 | Per-device invoice numbering | Works offline; matches ZATCA's per-device (EGS) chain model |
| 8 | 2026-11-19 | Shared package consumed as TS source (`exports` → `src/index.ts`); API prod bundled with tsup inlining shared | No build step or watch process; works in Vite, tsx and Vitest; one prod artifact |
| 9 | 2026-11-19 | ESM + `moduleResolution: Bundler`, extensionless imports, `tsc --noEmit` per workspace (no project refs) | Simplest setup that all tools (Vite, tsx, tsup, Vitest) accept |
| 10 | 2026-11-19 | Money columns `bigint` (Drizzle `mode:'number'`) | int4 caps at ~21.4M SAR per value (too tight for expenses/aggregates as tenants grow); bigint avoids a later migration while JS numbers stay safe to 2^53 |
| 11 | 2026-11-19 | Enums as `text` + CHECK; rates in basis points | Adding values needs no pgEnum migration; integer math only |
| 12 | 2026-11-19 | camelCase API/TS, snake_case DB via Drizzle `casing` | One mapping rule, no per-column names |
| 13 | 2026-11-19 | Tenant isolation in app code (scoped queries + `assertOwned`), plain FKs on `id`; RLS deferred | Simplest for MVP; tests cover isolation; RLS can be added without schema changes |
| 14 | 2026-11-19 | Single `users.role` + nullable `branch_id`; email globally unique | Login without a tenant picker; memberships table can be added for multi-branch staff later |
| 15 | 2026-11-19 | Catalog and stations tenant-level; areas/tables branch-level | Chains share a menu; per-branch overrides are additive later |
| 16 | 2026-11-19 | bcryptjs for passwords (cost 12) and PINs (cost 10) | Pure JS: no native build on alpine; same lib verifies PINs offline in the browser |
| 17 | 2026-11-19 | Device token = opaque `dvt_` random token stored as sha256; sync/stream authenticated by device, not user | Instant revocation; offline orders still push after the user session expires |
| 18 | 2026-11-19 | Access JWT 15 min + rotating opaque refresh token in HttpOnly cookie; PIN JWT 12h without refresh | XSS can't steal long-lived creds; PIN sessions cannot reach the back office |
| 19 | 2026-11-19 | Offline PIN login by picking a user then a local bcrypt check; PIN is identity, not a security boundary | One hash compare per login (fast on tablets); brute-force risk accepted and mitigated (see §4) |
| 20 | 2026-11-19 | Invoice `id` = ZATCA UUID; counter per device shared by invoices and credit notes; lost device storage → new device code | Matches the EGS ICV model; never duplicate counters |
| 21 | 2026-11-19 | Pull cursor = per-tenant `sync_seq` bumped under row lock; transactional cross-device state via SSE + `/orders/open` snapshot | Commit-ordered cursor with no skipped rows; keeps high-volume order writes off the tenant lock |
| 22 | 2026-11-19 | SSE fan-out via in-process event bus; fetch-based SSE reader on the client | Single API instance in MVP; switch to Postgres LISTEN/NOTIFY for multi-instance; headers carry auth |
| 23 | 2026-11-19 | Push ops are aggregate-level (`order.upsert/settle/refund`, `shift.open/close`, `cash_movement.create`), one server txn per op; fiscal docs never rejected for chain gaps (`chain_ok` flag) | Atomic sale (order + payments + invoice + posting); an outbox can't get stuck on a fiscal record |
| 24 | 2026-11-19 | `hash_scheme` column on invoices; SHA-256 via `@noble/hashes` | Phase 2 can switch to the XML hash without breaking the chain; works on non-HTTPS origins |
| 25 | 2026-11-19 | Migrations: drizzle-kit generate (committed SQL); applied by programmatic migrator (`db:migrate` in dev, on boot in prod) | drizzle-kit not needed in the prod image |
| 26 | 2026-11-19 | User-confirmed: admin email unique globally; default manager-PIN discount threshold 10% (editable setting) | Simple email login with no tenant picker; sensible cashier control |
| 27 | 2026-11-19 | Tablet demo over HTTPS via a local Caddy reverse proxy with an mkcert certificate (added in M5.2) | Service worker and PWA install need a secure origin on LAN IPs; keeps the demo fully local |
| 28 | 2026-11-19 | Add `GET /device/staff` (online staff list for PIN tiles) in M0 | PIN login must be demoable before `/sync/pull` lands in M1.3; carries no hashes |
| 29 | 2026-11-19 | Arabic currency label stays "ر.س" (not the new U+20C1 riyal sign); UI renders amounts inside `<bdi dir="ltr">` | Renders in every font and on browser-printed 80mm receipts; bdi keeps the minus sign and digits in order in RTL. One-line switch in `formatHalalas` later |
| 30 | 2026-11-19 | `trustProxy` from `TRUST_PROXY` env (default off); pin-login limiter keyed on the normalised device token | Review M0.7: a forged XFF and a changed Bearer case bypassed the login and PIN rate limits |
| 31 | 2026-11-19 | `/settings` = `{ tenant, branch }`; PATCH has optional `tenant`/`branch` sections, each with its own row `version`, applied atomically with one `change_seq`; any stale section → 409 with `section`, nothing written | Two rows behind one form; per-row versions keep the normal optimistic-lock rule with no synthetic combined version |
| 32 | 2026-11-19 | Deletes are soft. Referenced-by-live-rows → `409 CONFLICT has_dependants` (category→items, station→items/active devices, area→tables). Owned children are cascade soft-deleted (item→links, modifier group→modifiers+links). Users soft-deleted; history keeps FKs | Never silently re-route kitchen tickets or orphan items; links and modifiers have no meaning without their parent; fiscal history must keep its references |
| 33 | 2026-11-19 | BO lists return live active+inactive rows, `ORDER BY sort_order, id`, unpaginated; pull sends inactive rows as entities (not tombstones) | Back office must re-activate items; POS filters `isActive`; UUIDv7 id gives stable creation order without collation issues |
| 34 | 2026-11-19 | Two DTO tiers: flat `XDto` 1:1 with tables (pull, Dexie) and `ItemAdminDto`/`ModifierGroupAdminDto` that embed links / modifiers + itemCount for the back office | Pull keeps per-row change_seq/tombstones (no parent bump when a link changes); the back office gets each screen in one request |
| 35 | 2026-11-19 | `resolveBranchId`: branch-bound actor → own branch only (403 otherwise); tenant-wide actor → `?branchId=`/body or the oldest active branch. Tables inherit the branch from their area | Single-branch MVP UI sends nothing; the API is multi-branch correct without changes |
| 36 | 2026-11-19 | Staff credential matrix: owner/admin email+password required; manager PIN required, login optional; cashier/kitchen PIN only. Only owners manage owner/admin; no self delete/deactivate/role/branch change; ≥1 active owner; credential/role changes revoke refresh tokens | Matches PRD roles; prevents lockout and privilege escalation by admins; keeps the global email namespace for back-office users only |
| 37 | 2026-11-19 | Uploads on local disk `UPLOAD_DIR/<tenantId>/<uuidv4>.<ext>`, served unauthenticated at `/uploads/*` with immutable caching; magic-byte check (jpeg/png/webp), ≤ `UPLOAD_MAX_BYTES`, no resize; image fields accept only `/uploads/<own tenantId>/…` paths | `<img>` can't send auth and the content is public (menu, receipt logo); v4 (not v7) names because monotonic v7 ids are partly guessable; same-origin paths keep the SW cache and prevent tracking URLs |
| 38 | 2026-11-19 | Demo seed images committed under `apps/api/src/seed/assets/menu/` (+ `CREDITS.md`) and copied to `UPLOAD_DIR/<tenantId>/seed-<slug>-<hash8>.webp` on every seed | Content-hashed names keep re-seeding idempotent, repair a wiped volume and bust immutable caches |
| 39 | 2026-11-19 | Pull: `reset` when cursor is absent/invalid **or ahead of `sync_seq`**; full pulls ignore `change_seq`; tombstones selected by `change_seq > since` | A re-seeded DB would otherwise strand devices with a future cursor; seeded rows can have `change_seq = 0` |
| 40 | 2026-11-19 | Input normalisation in shared zod: emails trimmed + lower-cased before validation (also login); nullable text/format fields map `''` → null; no zod `.default()` in inputs; `vatRateBp` read-only in M1; PIN/password are strict write-only (never `''`) | Forms send `''`; a `.default()` inside a `.partial()` PATCH schema would silently reset fields; a blank PIN field must not clear the PIN |
| 41 | 2026-11-19 | `PUT /items/:id/modifier-groups` is last-write-wins (no version) and diffs the link rows (soft-delete / update / insert) | Simple for the item form; diffing keeps unchanged links' change_seq untouched so pulls stay small |
| 42 | 2026-11-19 | No Workbox runtime route for `/api` (this replaces the planned `NetworkOnly` route): `/api` and `/uploads` stay in the `navigateFallback` denylist, so API calls bypass the service worker entirely | A `NetworkOnly` route adds a service-worker hop without any benefit (nothing is cached), and it can interfere with streaming responses (the M3 SSE stream) and with request aborts |
