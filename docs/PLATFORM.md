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

## Demo reset and console-created tenants
`demo:reset` drops and recreates the whole schema, so **every console-created tenant, its data and the audit log are deleted** along with the demo tenant, and the platform admin is recreated from the variables. It is only allowed with `DEPLOY_ENV` `development` or `demo` (in `demo` console tenants do not block it); with `DEPLOY_ENV=production` it always refuses. Use the demo environment for rehearsing the console, never for data you want to keep.
