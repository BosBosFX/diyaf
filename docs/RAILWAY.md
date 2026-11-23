# Railway runbook (demo deploy, M5.5)

Source of truth: `docs/ARCHITECTURE.md` §14.1 (topology), §14.3 (env), §14.4 (demo reset). There is **no** `railway.json` or `railway.toml` (deprecated by Railway; new services cannot opt in). "Config as code" here means the two Dockerfiles in `docker/` (build + `CMD`) plus the service variables below.

```
browser ──https──► Railway edge (TLS) ──http $PORT──► web  (Caddy: static PWA + reverse proxy)
                                          ──private network──► api.railway.internal:3000 ──► Postgres
```

- Region: **EU West** for every service and the volume.
- Only `web` has a public domain (`https://<name>.up.railway.app`). `api` and `Postgres` stay private.
- Replicas: **1** for both (in-process SSE bus and in-memory rate limits).
- Never put real secrets in this repo or in chat. Generate them at deploy time with `openssl rand` and store them as sealed variables.

## 0. Prerequisites

- Railway CLI installed, `railway login` done by the user (browser login), account on a plan that allows volumes.
- A **dedicated** SSH key registered with the Railway account that owns the project: `ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519_diyaf -C diyaf-railway`, then register it (dashboard https://railway.com/account/ssh-keys, or `railway ssh keys add` and choose it by fingerprint; `-k <path>` fails for non-default key names). `railway ssh` (seed, demo reset) fails with "No registered SSH keys found" otherwise.
- Always call `railway ssh` as `SSH_AUTH_SOCK= railway ssh --service api -i ~/.ssh/id_ed25519_diyaf -- <cmd>`. If your ssh agent holds keys of other Railway accounts, the gateway may match one of them and answer with that other account's info instead of running the command in your container. Emptying `SSH_AUTH_SOCK` plus `-i` forces the Diyaf key. The npm script reads the key path from `RAILWAY_SSH_KEY` (default `~/.ssh/id_ed25519_diyaf`).
- This repo pushed to GitHub (Railway builds from the repo), or deploy from the local directory with `railway up`.
- The images build locally first: `npm run prod:up` (see `docs/DEMO.en.md`, "Rehearsal"). If it works there, it works on Railway.

## 1. Create the project and services

Dashboard (or CLI `railway init`, then add services):

1. New project, name e.g. `diyaf-demo`. Region **EU West** (Service Settings, Region).
2. Add **Postgres** (Railway template). Nothing to configure.
3. Add service **`api`** from the GitHub repo (or `railway up --service api`).
4. Add service **`web`** from the same repo.

CLI route that worked (M5.5): `railway link -p diyaf -e production`, `railway add -d postgres`, `railway add -s api`, `railway add -s web` (empty services; the empty services show one FAILED "no build" deployment, ignore it), then variables (section 3), then `railway service link api && railway volume add --mount-path /data/uploads` (the `--service` flag panics on `volume add`; link the service first), then `railway up --service api --detach` and `railway up --service web --detach` from the repo root. `railway up` picks the Dockerfile through `RAILWAY_DOCKERFILE_PATH` even though `railway environment config` still lists the builder as RAILPACK.

Region: the project default is `iad` (US East). Set every service (Postgres included, while empty) with `railway service scale --service <name> eu-west=1 iad=0`, then confirm with `railway environment config --json` that `multiRegionConfig` only lists `europe-west4-drams3a`. A leftover `iad` entry means 2 replicas and a deployment that fails before building.

## 2. Secrets (generate at deploy time)

```bash
openssl rand -base64 48            # JWT_SECRET
openssl rand -base64 18            # SEED_OWNER_PASSWORD   (strong, not the repo default)
openssl rand -base64 18            # SEED_MANAGER_PASSWORD (strong, not the repo default)
```

Keep the owner and manager passwords in the user's password manager. They are **not** written in any doc, and the demo guide never prints them. In production the seed and `demo-reset` CLIs refuse to run while either still equals its repo default, and they never print the passwords.

## 3. Variables

### `api`

| Variable                       | Value                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `RAILWAY_DOCKERFILE_PATH`      | `/docker/api.Dockerfile` (leading `/`)                                            |
| `NODE_ENV`                     | `production`                                                                      |
| `API_HOST`                     | `::` (Railway private DNS may be IPv6 only; Node listens dual-stack)              |
| `API_PORT`                     | `3000`                                                                            |
| `PORT`                         | `3000` (the healthcheck targets `PORT`)                                           |
| `DATABASE_URL`                 | `${{Postgres.DATABASE_URL}}` (the private URL)                                    |
| `JWT_SECRET`                   | generated above, sealed                                                           |
| `COOKIE_SECURE`                | `true`                                                                            |
| `TRUST_PROXY`                  | `false` (see below)                                                               |
| `LOGIN_RATE_LIMIT`             | `30`                                                                              |
| `RUN_MIGRATIONS`               | `true` (migrate on boot)                                                          |
| `UPLOAD_DIR`                   | `/data/uploads` (must be absolute in production)                                  |
| `RAILWAY_RUN_UID`              | `0` (Railway mounts volumes as root; the image runs as `node`)                    |
| `LOG_LEVEL`                    | `info`                                                                            |
| `SEED_OWNER_EMAIL`             | e.g. `owner@diyaf.demo`                                                           |
| `SEED_OWNER_PASSWORD`          | generated above, sealed                                                           |
| `SEED_MANAGER_PASSWORD`        | generated above, sealed                                                           |
| `SEED_MANAGER_PIN`, `SEED_CASHIER_PIN`, `SEED_KITCHEN_PIN` | 4 to 6 digits each (defaults 2468 / 1234 / 5678)                                                        |

`TRUST_PROXY=false` is deliberate (decision #126): Railway's edge header contract is not documented, so the api cannot safely trust `X-Forwarded-For`. All clients then share one login bucket, which is why `LOGIN_RATE_LIMIT=30`. The PIN limiter is per device token and is unaffected.

### `web`

| Variable                  | Value                                                           |
| ------------------------- | --------------------------------------------------------------- |
| `RAILWAY_DOCKERFILE_PATH` | `/docker/web.Dockerfile`                                        |
| `API_UPSTREAM`            | `http://${{api.RAILWAY_PRIVATE_DOMAIN}}:3000`                   |

`PORT` is injected by Railway; Caddy listens on it.

### CLI equivalents (copy-paste, after `railway link`)

```bash
railway variables --service api --set NODE_ENV=production --set API_HOST=:: --set API_PORT=3000 \
  --set PORT=3000 --set COOKIE_SECURE=true --set TRUST_PROXY=false --set LOGIN_RATE_LIMIT=30 \
  --set RUN_MIGRATIONS=true --set UPLOAD_DIR=/data/uploads --set RAILWAY_RUN_UID=0 --set LOG_LEVEL=info \
  --set RAILWAY_DOCKERFILE_PATH=/docker/api.Dockerfile \
  --set 'DATABASE_URL=${{Postgres.DATABASE_URL}}'
# secrets: read them from your password manager / a shell variable, never type them into shared history
railway variables --service api --set "JWT_SECRET=$JWT_SECRET" \
  --set "SEED_OWNER_PASSWORD=$OWNER_PW" --set "SEED_MANAGER_PASSWORD=$MANAGER_PW"
railway variables --service api --set SEED_OWNER_EMAIL=owner@diyaf.demo \
  --set SEED_MANAGER_PIN=<4-6 digits> --set SEED_CASHIER_PIN=<4-6 digits> --set SEED_KITCHEN_PIN=<4-6 digits>

railway variables --service web --set RAILWAY_DOCKERFILE_PATH=/docker/web.Dockerfile \
  --set 'API_UPSTREAM=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:3000'
```

Then seal the secret variables in the dashboard (Variables, "Seal"). Sealed values can no longer be read back, so keep your own copy.

## 4. Volume, healthchecks, domain

- **Volume**: on `api`, create a volume `api-uploads` mounted at **`/data/uploads`** (Dashboard: service, Settings, Volumes; or `railway volume add --service api --mount-path /data/uploads`). Volumes are mounted at runtime only, not at build or pre-deploy time, which is why migrations run at boot.
- **Healthchecks** (set in the dashboard: `railway environment edit` did not accept `deploy.healthcheckPath` from the CLI; Service Settings, Deploy): `api` path `/api/v1/health`, timeout 120 s. `web` path `/`. Restart policy on failure for both.
- **Domain**: on `web` only, "Generate Domain", target port = the `PORT` value (Railway injects 8080 for Caddy; if asked, use the port shown in the deploy logs: `:8080`). Do not add a domain to `api`.
- **Builder check**: after the first build, open the deployment and confirm the builder is Dockerfile. If `RAILWAY_DOCKERFILE_PATH` is ignored (known Railway issue), set the builder and Dockerfile path in Service Settings instead.

## 5. First deploy and seed

1. Deploy `api` first (it migrates on boot), wait until healthy, then deploy `web`. Start order does not matter functionally (Caddy resolves the upstream per request) but a cold `api` gives a few 502s.
2. Check: `curl https://<name>.up.railway.app/api/v1/health` returns `{"status":"ok","db":"ok",...}`; open the URL in Chrome.
3. Seed (first time, and every time you want a clean demo):

```bash
railway link                      # once, choose the project and environment
npm run demo:reset:railway        # = SSH_AUTH_SOCK= railway ssh --service api -i ~/.ssh/id_ed25519_diyaf -- env DEMO_RESET_CONFIRM=yes node apps/api/dist/demo-reset.js
```

It runs **inside the deployed api container**, where the private `DATABASE_URL`, the `/data/uploads` volume and the seed photos are (`railway run` would run on the laptop, which reaches neither). It drops and recreates the schema, migrates, wipes the tenant upload folders and reseeds one demo tenant; the first registered tablet is `P01` again. It **refuses** if the database holds any tenant other than `demo`, so it can never wipe a real customer. The passwords are not printed (they come from the sealed variables).

`railway ssh` joins its arguments into one string, so do **not** wrap the command in `sh -c '...'` (the quotes are lost and the container only sets a variable and exits 0 silently). Use `env VAR=value cmd` as above. The command ends by printing `Reset complete: tenants=1, devices=0, next device code P01`; if you do not see that line, the reset did not run.

To seed without wiping (idempotent top-up): `SSH_AUTH_SOCK= railway ssh --service api -i ~/.ssh/id_ed25519_diyaf -- node apps/api/dist/seed.js`.

Tablets bound to a wiped database recover by themselves: the unknown device token answers 401, the app goes to "Register again". Sync the tablet first (pending 0, failed 0) before a reset.

## 6. Redeploy, logs, rollback

- Redeploy after a push: Railway redeploys on every push to the linked branch; or `railway up --service api` / `--service web` from this directory.
- A service with a volume restarts on each deploy, so `api` is unavailable for a few seconds. The POS queues offline, so this is fine for the demo.
- Logs: `railway logs --service api` (and `--service web`).
- Rollback: Dashboard, service, Deployments, pick the previous successful deployment, "Redeploy" (or "Rollback"). The database schema only moves forward (migrations are additive); if a bad migration ships, fix forward, or `npm run demo:reset:railway` since this is demo data.
- Variables changed? Railway redeploys the service automatically.

## 7. Gotchas

- Private network DNS may resolve to IPv6 only (environments created before 2025-10-16): that is why `api` binds `::`.
- The private network does not exist at build time; volumes are not mounted at build or pre-deploy time. Hence migrate-on-boot and no pre-deploy command.
- Railway's edge limits request duration, so the KDS SSE stream is cut now and then and the client reconnects to a fresh snapshot (by design, decision #86).
- 502 right after a deploy: wait for the healthcheck to go green.
- `JWT_SECRET` containing `dev-only`, `COOKIE_SECURE=false` or a relative `UPLOAD_DIR` make the api refuse to boot in production; read the deploy log for the exact message.
- Never set `TRUST_PROXY=true`. Upgrade path after the demo is in ARCHITECTURE §14.1.

## 8. M14 upgrade of the current environment (rename to `demo`)

Decision 2026-11-22: there is **one** Railway environment for now. The existing one (named `production` from M5.5) becomes `demo` and serves as staging/dev. Its URL (`https://diyaf.up.railway.app`), data, volume and the installed tablet PWA stay. A separate `production` environment comes later (section 9). There is no custom domain, so the platform console lives at `https://diyaf.up.railway.app/platform`.

New api variables (ARCHITECTURE §20.1, §20.7). `PLATFORM_JWT_SECRET` is **required whenever `DEPLOY_ENV` is not `development`** (demo and production): at least 32 chars and different from `JWT_SECRET`. Without it the api refuses to boot and the deploy crash-loops.

| Variable                        | Value (demo)                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `DEPLOY_ENV`                    | `demo`                                                                        |
| `PLATFORM_JWT_SECRET`           | `openssl rand -base64 48`, sealed, never equal to `JWT_SECRET`                |
| `PLATFORM_LOGIN_RATE_LIMIT`     | `10` (shared bucket because `TRUST_PROXY=false`, like `LOGIN_RATE_LIMIT=30`)  |
| `PLATFORM_ACCESS_TOKEN_TTL`     | optional, default `10m`                                                       |
| `PLATFORM_HOST`                 | leave unset (no console domain)                                               |
| `PLATFORM_ADMIN_EMAIL`          | the operator's email                                                          |
| `PLATFORM_ADMIN_PASSWORD`       | `openssl rand -base64 18` (12+ chars), sealed, kept in the password manager   |

Steps (run only after the milestone is approved):

1. Rename: Dashboard, Project Settings (or Environments menu), the environment, Rename to `demo`. The CLI has no rename command. Then `railway link` again and pick `demo`. Confirm the domain is unchanged.
2. Generate and set the variables (secrets from a shell variable, never typed in shared history):
   ```bash
   PLATFORM_JWT_SECRET=$(openssl rand -base64 48)
   PLATFORM_ADMIN_PASSWORD=$(openssl rand -base64 18)   # store it in the password manager now
   railway variables --environment demo --service api --set DEPLOY_ENV=demo \
     --set PLATFORM_LOGIN_RATE_LIMIT=10 --set PLATFORM_ADMIN_EMAIL=<operator email> \
     --set "PLATFORM_JWT_SECRET=$PLATFORM_JWT_SECRET" --set "PLATFORM_ADMIN_PASSWORD=$PLATFORM_ADMIN_PASSWORD"
   ```
   Seal both secrets in the dashboard. Setting variables triggers a redeploy: set them **before** deploying the new image, or the old image just restarts and ignores them.
3. Deploy order: `railway up --environment demo --service api --detach`, wait until `GET /api/v1/health` is healthy (migrations run on boot), then `railway up --environment demo --service web --detach`.
4. Bootstrap the platform admin (`demo:reset` and `db:seed` also run it; a plain deploy does not):
   ```bash
   RAILWAY_ENV=demo npm run platform:bootstrap:railway     # prints "platform admin: created" (or "exists")
   ```
5. Check:
   ```bash
   curl -s https://diyaf.up.railway.app/api/v1/health      # {"status":"ok","db":"ok",...,"deployEnv":"demo"}
   ```
   Open `https://diyaf.up.railway.app/platform` and sign in (it shows the demo ribbon). Open `/` and sign in as the owner to confirm tenants are unaffected.

`npm run demo:reset:railway` targets `demo` (override with `RAILWAY_ENV`, but a `production` api refuses the reset anyway). It wipes console-created tenants and recreates the platform admin from the variables.

## 9. Later: create `production` (backlog, before real customers)

Not created yet, to save quota. When it is time (ARCHITECTURE §20.7):

1. `railway environment new production` (or Dashboard). Duplicate the service configuration, **not** the data.
2. The environment gets its **own** Postgres, its own `api-uploads` volume (`/data/uploads`) and its own domain (generate one on `web`; add a custom domain then, and set `PLATFORM_HOST` only if the console gets a dedicated one).
3. Variables on `api`: everything in section 3 **except all `SEED_*`** (production never holds the demo tenant, and `db:seed` / `demo:reset` refuse there), plus `DEPLOY_ENV=production`, **new** `JWT_SECRET` and `PLATFORM_JWT_SECRET` (never shared with demo), `PLATFORM_LOGIN_RATE_LIMIT=10`, `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD`. Region EU West, replicas 1, `web` as in section 3.
4. Deploy api, then web, then `RAILWAY_ENV=production npm run platform:bootstrap:railway`. Delete `PLATFORM_ADMIN_PASSWORD` from the variables afterwards (it is only needed for the bootstrap; set it again with `PLATFORM_ADMIN_RESET_PASSWORD=yes` to recover a lost password, then clear both).
5. Add that URL to the uptime checker (section 10) and set up backups (not covered yet).

## 10. Uptime checker

Chosen: **UptimeRobot** (free plan: 50 monitors, 5 minute interval, email alerts, keyword monitoring, no card). Better Stack is the alternative. The endpoint answers **200 with `"db":"down"`** when Postgres is unreachable, so a plain HTTP check is not enough: use a keyword check.

The user creates it (an account and the alert email are theirs):

1. Sign up at https://uptimerobot.com, confirm the email.
2. Dashboard, "+ New monitor", type **Keyword**.
3. URL `https://diyaf.up.railway.app/api/v1/health`. Keyword `"db":"ok"`, alert when the keyword **does not exist**. Interval 5 minutes. Name `Diyaf demo api`.
4. Alert contacts: tick the user's email (Integrations to add more). Save.
5. Test once: stop the api (Dashboard, service, Deployments, Remove/stop, or `railway down --service api --environment demo`), wait for the alert email, then redeploy with `railway up --service api --environment demo --detach`.
6. When `production` exists, add a second monitor with its own URL.

A non-200 response (502 while the api is down) also fails the keyword check, so both failure modes alert.

## 11. Reading logs

```bash
railway logs --environment demo --service api                         # stream (Ctrl-C to stop)
railway logs --environment demo --service api --lines 200             # last 200 lines, no streaming
railway logs --environment demo --service api --since 1h --filter '@level:error'
railway logs --environment demo --service api --since 2d --until 1d --json
railway logs --environment demo --service web --http --filter '@httpStatus:>=500'
railway logs --environment demo --service api --build                 # build logs
railway logs --environment demo --service api --filter 'platform'    # text search
```

- `--since` / `--until` take durations (`30m`, `1h`, `2d`) or timestamps. `--json` gives one object per line (pipe to `jq`). The api logs JSON (pino) lines, so `--json` plus `jq 'select(.level>=50)'` also works.
- Dashboard: service, **Logs** tab (search box takes the same filter syntax), and **Observability** for charts.
- Retention depends on the plan: **7 days on Hobby** (30 on Pro). Older logs are gone; copy what you need with `--json > file`.
- Passwords and tokens are never logged by the api; the platform console writes a database audit log (`/platform`, Audit) that is kept as data, not as logs.

## 12. AI variables (M16, `api` service, `demo` environment)

Names only; values are never written in this repo or in chat. Set 2026-11-23 on `demo` (ARCHITECTURE §21.8):

| Variable               | Value                                                                  |
| ---------------------- | ---------------------------------------------------------------------- |
| `AI_MASTER_KEYS`       | `k1:<base64 of 32 random bytes>` (`openssl rand -base64 32`), sealed   |
| `AI_MASTER_KEY_ACTIVE` | `k1` (must be one of the ids in `AI_MASTER_KEYS`)                      |
| `AI_ENABLED`           | `true` (`false` = kill switch for every tenant)                        |
| `AI_FAKE_DELAY_MS`     | `15` (fake provider streams visibly)                                   |
| `AI_ASK_RATE_LIMIT`    | optional, default `10` asks per minute per user                        |

```bash
railway variables --environment demo --service api --skip-deploys \
  --set "AI_MASTER_KEYS=k1:$(openssl rand -base64 32)" --set AI_MASTER_KEY_ACTIVE=k1 --set AI_FAKE_DELAY_MS=15
```

Run it with a shell that does not log the expanded value, and seal `AI_MASTER_KEYS` in the dashboard.

**Keep the master key safe.** Provider API keys entered in the platform console are stored AES-256-GCM encrypted with it. If it is lost, the stored keys cannot be decrypted and must be entered again in `/platform/ai`. Keep a copy in the password manager. `demo:reset` keeps the encrypted keys, so it must keep running with the same master key.

**Rotation** (ARCHITECTURE §21.2, §21.8):

1. Append a new key: `AI_MASTER_KEYS=k1:...,k2:<new base64>` and set `AI_MASTER_KEY_ACTIVE=k2`. Deploy the api (variable change redeploys).
2. Re-encrypt the stored keys: `RAILWAY_ENV=demo npm run ai:rotate-master-key:railway` (runs inside the api container via `railway ssh`, same key rules as section 5).
3. Once it reports all keys on `k2`, remove `k1` from `AI_MASTER_KEYS` and deploy again.
