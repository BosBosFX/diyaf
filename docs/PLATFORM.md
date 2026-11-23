# Platform console: operator notes

The console is for the Diyaf operator (not restaurant staff). It lives at `/platform` of the web domain (demo: https://diyaf.up.railway.app/platform) and uses its own login realm: platform tokens never work on restaurant routes and vice versa. Design: `docs/ARCHITECTURE.md` §20. In `DEPLOY_ENV=demo` the console shows a demo ribbon.

## Signing in
Open `/platform`, sign in with the platform admin email and password. Five wrong passwords lock the account for 15 minutes (the right password is refused during the lock). Sessions are short (access token 10 minutes, refreshed automatically; idle and absolute limits apply). Sign out when finished.

## Create a tenant
Tenants, "New tenant": name, slug, owner name and email, (optional) logo. The system creates the tenant, a first branch, the chart of accounts, a station and the owner in one step. A **temporary password** for the owner is shown **once**; copy it and hand it over securely. It cannot be shown again (reset it instead). The owner must change it at first sign-in, and it expires if unused. A duplicate slug or owner email is rejected with the field named.

## Suspend and reactivate
Tenant page, Suspend, a **reason is required**. The tenant's users, tablets and sync get "account suspended" at once, refresh tokens are revoked, and offline tablets keep their queued data and push it after reactivation. Reactivate from the same page; the reason is kept in the audit log.

## Reset an owner's password
Tenant page, Reset owner password. A new temporary password is shown once, same rules as creation, and the owner's sessions end.

## Usage
The tenant page shows counts (branches, users, devices, orders, last activity) to see who is actually using the product. No financial figures are shown.

## Audit log
Audit lists every console action (who, what, target, reason, time). Each action writes exactly one row, and passwords never appear in it. It cannot be edited from the console.

## Platform admin: bootstrap and password reset
There is no sign-up and no endpoint that creates admins. The first admin is created from variables by a CLI:

| Where | Command |
|---|---|
| Local dev (host `.env`) | `npm run platform:bootstrap` |
| Local prod stack | `npm run platform:bootstrap:prod` |
| Railway | `RAILWAY_ENV=demo npm run platform:bootstrap:railway` (or `production`) |

Needs `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` (12+ chars; in production never equal to a `SEED_*` password) on the api. It prints one of: `created`, `exists` (nothing changed), `password_reset`, `skipped` (variables missing or invalid). The password is never printed.

Lost password: set `PLATFORM_ADMIN_PASSWORD` to a new value and `PLATFORM_ADMIN_RESET_PASSWORD=yes`, run the bootstrap (prints `password_reset`: new hash, lock cleared, all sessions revoked, audited), then remove `PLATFORM_ADMIN_RESET_PASSWORD` and, in production, the password variable.

## AI assistant console («اسأل ضياف»)
The restaurant-facing assistant and the daily insight card are described for owners in guide chapter 12 (`docs/guide/en/12-assistant.md`, including exactly what data is sent to the provider). This section is the operator side. Design: `docs/ARCHITECTURE.md` §21.

Where: **AI** in the console nav (`/platform/ai`: defaults, providers, keys, models), `/platform/ai/usage` (usage and cost), and an **AI** card on each tenant's page. Every view and change writes one audit row, like the rest of the console. **USD appears only here**: owners see their allowance as a percentage, never money.

Banners on `/platform/ai`:
- **Master key not configured**: `AI_MASTER_KEYS` / `AI_MASTER_KEY_ACTIVE` are empty, so provider keys cannot be stored (the fake provider still works). See "Master key" below.
- **AI switched off by the operator**: `AI_ENABLED=false` on the api. Every tenant gets "temporarily unavailable"; the console still works. This is the kill switch.

### Providers
Seeded: **OpenAI** (slug `openai`, adapter `openai`, enabled, no key) and **Demo (fake)** (slug `fake`, adapter `fake`, needs no key; never created when `DEPLOY_ENV=production`).
- **Add provider**: name, slug (unique, cannot change later), adapter (one of the adapters the api has; cannot change later), base URL (https only, no credentials in it; empty = the adapter's default endpoint), enabled.
- **Enabled** toggle: tenants whose model belongs to a disabled provider get "temporarily unavailable".
- **Health**: last success and last error kind (for example `auth`, `quota_exhausted`, `rate_limited`). The provider's own error text is never stored or shown, because it can echo part of the key.
- **Verify** (optionally with one of its models): checks the key and the model with the provider. It spends no tokens and adds no usage; it shows the result and the latency and updates the health.
- **Delete**: soft delete; its live models go with it and its key is destroyed. Refused while one of its models is the platform default or a tenant's override; the message lists them. Past usage keeps pointing at it.

### Setting, replacing and removing a key
Keys are **write-only**. Nobody can read a key back: not the console, not the API, not the logs, not the audit.
1. On the provider, tap **Set key** (or **Replace key**), paste the provider's API key and save. The field is never pre-filled and is cleared on close.
2. The key chip then shows «مُعَدّ ••••abcd · fp 1a2b3c4d5e6f · date» (set, last 4 characters, fingerprint, date). Without a key it shows «غير مُعَدّ».
3. Tap **Verify** to check the key works.

- **Fingerprint** = the first 12 hex characters of the SHA-256 of the key. To check which key is stored, compute it from your own copy on your machine: `read -rs K; printf %s "$K" | sha256sum | cut -c1-12; unset K`. The audit row for a key change holds only last 4 + fingerprint.
- **Replace** overwrites the old key; there is no key history except the audit rows.
- **Remove key** (asks to confirm): tenants using that provider get "temporarily unavailable" until a key is set again.
- The fake provider refuses a key (`key_not_supported`).
- Saving a key while the master key is not configured fails with `master_key_missing`.
- A warning on the chip means the key was encrypted with a master key the api no longer has. Put that master key back in `AI_MASTER_KEYS`, or enter the API key again.

### Master key and rotation
Provider keys are encrypted in the database with a master key that lives only in the api's environment (never derived from `JWT_SECRET`):

| Variable | Value |
|---|---|
| `AI_MASTER_KEYS` | Comma-separated `id:base64` pairs, e.g. `k1:<32 bytes base64>`. Id: 1 to 16 lowercase letters or digits. Generate a value with `openssl rand -base64 32` |
| `AI_MASTER_KEY_ACTIVE` | The id used for new encryptions; must be one of the ids above |

A malformed value stops the api from starting. Keep the master key in the password manager: if it is lost, every provider key must be entered again. On Railway it is a sealed variable (`docs/RAILWAY.md`).

**Rotation** (no downtime, nothing to re-enter):
1. Add the new key to the list: `AI_MASTER_KEYS=k1:…,k2:…`.
2. Set `AI_MASTER_KEY_ACTIVE=k2` and deploy.
3. Run the rotation command. Every provider key still under `k1` is re-encrypted under `k2`; it prints counts only and writes one audit row (`ai.master_key_rotate`, actor `cli`).
4. Remove `k1` from `AI_MASTER_KEYS` and deploy again.

| Where | Command |
|---|---|
| Local dev (host `.env`) | `npm run ai:rotate-master-key` |
| Local prod stack | `npm run ai:rotate-master-key:prod` |
| Railway | `RAILWAY_ENV=demo npm run ai:rotate-master-key:railway` (or `production`). Like `platform:bootstrap:railway`, `RAILWAY_ENV` is required (no default; the script stops if it is unset), and the same SSH key rules apply |

### Models and prices
Each provider has its models: display name, model id as the provider names it (cannot change later, unique per provider), **input / cached input / output price in USD per 1M tokens** (decimals allowed, e.g. `0.10`), max output tokens (64 to 32,000; default 1,200), reasoning effort (`minimal`, `low`, `medium`, `high`, or the provider default), enabled. The table shows the default badge and how many tenants override to each model.

Seeded (prices as of 2026-11-23, editable):

| Model | Input | Cached input | Output (USD per 1M tokens) |
|---|---|---|---|
| `gpt-6.2-astra` | 8.00 | 0.40 | 40.00 |
| `gpt-6.2-sol` (**platform default**) | 2.00 | 0.10 | 10.00 |
| `gpt-6-luna` | 0.10 | 0.01 | 0.50 |
| `fake-1` (Demo provider) | 2.00 | 0.10 | 10.00 |

Cost of one provider call = (uncached input × input price + cached input × cached price + output × output price) ÷ 1,000,000. Example on `gpt-6.2-sol`: 3,000 input tokens of which 2,048 cached, and 400 output tokens → 952 × $2 + 2,048 × $0.10 + 400 × $10, ÷ 1M = **$0.006109**. A typical question takes two calls (fetch the figures, then write the answer).

- **New prices apply only to new requests.** Each usage row keeps the prices it was charged at, so past costs never change. The audit row shows the old and new prices.
- A disabled model makes its tenants "temporarily unavailable".
- **Delete** is refused while the model is the platform default or a tenant override; the message lists them.

### Defaults
The **Defaults** card applies to every tenant without its own setting:
- **Default model** (seeded: `gpt-6.2-sol`).
- **Default monthly cap per tenant** in USD (seeded: $5.00 per tenant per month; zero blocks every request).
- **Warning threshold** in % (seeded: 80): owners see "You've used most of this month's assistant allowance" from this point.
- **AI on for tenants without their own setting** (seeded: off). So a tenant created in the console has no assistant until you turn it on in its AI card or here.
- **Daily insight on by default** (seeded: on). Applies to tenants without their own AI setting, once AI is on for them.

Saving uses the version you loaded: if someone else saved first you get a conflict; reload and try again.

### A tenant's AI card
On the tenant's page:
- **Enabled**: the assistant and the insight card for this tenant. Off hides the button and the card completely.
- **Model**: «الافتراضي للمنصة (<model>)» (follow the platform default) or one live model. A model implies its provider.
- **Monthly cap** in USD: empty = the platform default (shown as the placeholder). `0` refuses every question.
- **Daily insight**: on or off.
- The **effective state**: ready, or why not (`operator_disabled`, `no_model`, `model_disabled`, `provider_disabled`, `no_key`). Any "not ready" shows the owner "temporarily unavailable".
- This month's cost, % of the cap with a bar, requests and tokens, and a link to the usage page filtered to this tenant.

How the cap works:
- The month is the tenant's calendar month in its own time zone; the cap renews on the 1st.
- The owner sees a warning from the warning %, and at 100% "This month's assistant allowance is used up. It renews on <1st of next month>." The daily insight pauses too.
- A call already running is never cut, so a tenant can go over the cap by at most one call (cents).
- **Raising the cap mid-month resumes the assistant at once** for that tenant (an open back office catches up within about a minute). Lowering it below what was already spent pauses it at once.
- The card can be edited while the tenant is suspended.

### Usage and cost
`/platform/ai/usage`: a month range (default this month, up to 24 months), grouped by **tenant**, **model** or **month**, with a tenant filter. Columns: requests (questions + daily insights), calls (provider calls), errors, input / cached / output tokens and cost, with a platform totals row. Figures are sums of the stored usage rows, never recomputed with today's prices. Tenant rows link to the tenant.

Diyaf stores no question, answer or prompt anywhere: usage rows hold counts, tokens, prices and cost only. Logs hold the same counts, never the text or a key.

### The demo tenant and the fake model
- The demo tenant is seeded with its own AI setting: **enabled, model `fake-1`, platform cap, insight on**. So the demo works with no OpenAI key: answers are templated from the real report figures, streamed slowly (`AI_FAKE_DELAY_MS`, 15 on demo) to look live, and priced like `gpt-6.2-sol` so the allowance % moves realistically.
- **To demo real answers**: set the OpenAI key, tap **Verify**, then on the demo tenant's AI card set **Model** back to «الافتراضي للمنصة (gpt-6.2-sol)» and save.
- **`demo:reset` keeps the platform AI setup**: providers (with the encrypted key), models and defaults are kept, encrypted with the same master key, so you don't re-enter the key after a reset. Tenant AI data (each tenant's AI setting, usage, insights) is wiped with everything else and the seed runs again, so **after every reset the demo tenant is back on `fake-1`**: switch its model to the platform default again for real answers.
- Production (`DEPLOY_ENV=production`) has no fake provider; `platform:bootstrap` seeds OpenAI, its models and the defaults.
- Confirmed in the code: `demo:reset` keeps only `ai_providers`, `ai_models` and `ai_platform_settings`; the demo tenant's AI setting is created again by the seed (enabled, `fake-1`, no own cap, insight on), whether or not an OpenAI key is stored.

## Demo reset and console-created tenants
`demo:reset` drops and recreates the whole schema, so **every console-created tenant, its data and the audit log are deleted** along with the demo tenant, and the platform admin is recreated from the variables. It is only allowed with `DEPLOY_ENV` `development` or `demo` (in `demo` console tenants do not block it); with `DEPLOY_ENV=production` it always refuses. Use the demo environment for rehearsing the console, never for data you want to keep.
