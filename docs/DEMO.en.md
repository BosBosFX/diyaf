# Diyaf demo guide (English)

Arabic version: `docs/DEMO.ar.md` (same structure). Deploy details: `docs/RAILWAY.md`.

> Passwords are never written here. The owner and manager passwords are the sealed Railway variables `SEED_OWNER_PASSWORD` and `SEED_MANAGER_PASSWORD` (locally, the values you put in `.env`). PINs (they only work on a registered device, so they are safe to print): cashier `1234`, kitchen `5678`, manager `2468` (the manager PIN approves discounts; defaults, overridable with `SEED_CASHIER_PIN`, `SEED_KITCHEN_PIN`, `SEED_MANAGER_PIN`). Owner email: `SEED_OWNER_EMAIL`. Manager email: `manager@diyaf.demo`.

## Prerequisites

- The Railway URL: `https://<name>.up.railway.app` (placeholder, fill in after deploy: `________________`).
- Android tablet with Chrome, charged, on reliable Wi-Fi.
- 80 mm **Bluetooth** thermal printer, paired with the tablet, with its vendor print-service plugin installed.
- On the laptop (only for resets): Railway CLI logged in and linked (`railway login`, `railway link`).

## One-time setup

1. Deploy per `docs/RAILWAY.md`.
2. First seed: `npm run demo:reset:railway`. Keep the owner and manager passwords from your password manager.
3. Check `https://<name>.up.railway.app/api/v1/health` shows `"status":"ok"`.

## Tablet setup

1. Open the Railway URL in Chrome and sign in once so the app loads fully.
2. **Install the PWA**: Chrome menu, "Install app" (or "Add to Home screen"). Open it from the new home-screen icon. (This is the manual PWA install check; e2e does not cover it.)
3. **Register the tablet as `P01`**: on the PIN screen tap "Device settings", sign in as the owner, open Device setup, register a POS device. The code shown must be `P01` after a fresh reset. Continue to the PIN screen.
4. **Printer**: Android Settings, Printing, enable the printer's print service plugin and add the Bluetooth printer. In the app, print a test receipt; in the print dialog choose the printer, paper = **80 mm roll**, margins **None**, scale **100 %**. If the receipt prints on the wrong width, fix the paper size in the plugin, not in the app.
5. Do one full test order and receipt before the client arrives.

## The demo script

1. **Back office (Arabic, then English).** Sign in as the owner (email and password above). Show the branded Arabic back office, open Menu, edit an item (change a price or name), then switch to English with the language toggle.
2. **Cashier and kitchen.** Sign out; on the PIN screen sign in as a cashier with the cashier PIN. Open a shift (enter the opening cash). Take a dine-in order: pick a table, add items with modifiers, apply a discount (the manager approves it with the manager PIN), send to kitchen. On a second device or browser tab, open the KDS as kitchen (kitchen PIN): the order appears live.
3. **Ready, split payment, receipt.** On the KDS bump the order to Ready. At the POS take a split payment (e.g. cash plus card), print the receipt. Scan the receipt QR with a ZATCA QR reader app: it must accept it.
4. **Offline.** Turn the tablet's **Wi-Fi off** (the Bluetooth printer keeps printing). The offline badge appears. Take 3 more orders and print each receipt. Turn Wi-Fi **on**: the pending counter drops to 0, and the KDS and reports update.
   - **Wi-Fi printer instead?** Keep Wi-Fi on and **unplug the router's internet uplink**. The POS shows the same offline badge because the server is unreachable. Plug it back in: sync resumes at once on reconnect, or within 30 seconds at most.
5. **Close the shift and show accounting.** Close the shift with a Z report. Sign in as the owner: Dashboard, VAT report, Trial balance (balanced), Profit and loss.
6. **PWA offline.** Close the app, switch the tablet to **airplane mode**, open the installed app from the icon: it still loads and the POS works.

## Rehearsal on the laptop (prod stack)

The laptop can run the exact images Railway runs. A tablet cannot use it (a LAN IP over http is not a secure context), so tablets always use Railway.

1. In `.env` set real values for `JWT_SECRET` (no "dev-only"; `openssl rand -base64 48`), `SEED_OWNER_PASSWORD` and `SEED_MANAGER_PASSWORD` (not the defaults).
2. `npm run prod:up`, then `npm run demo:reset:prod`.
3. Open `http://localhost:8080` in Chrome. For step 4, use DevTools, Network, "Offline" (or `docker compose -f docker-compose.prod.yml stop api`).
4. `npm run prod:logs` to watch, `npm run prod:down` to stop (`-v` on `docker compose` wipes its data).

## Reset between demos

1. Sync the tablet first: pending 0, failed 0. Close any open shift with a Z report.
2. `npm run demo:reset:railway`. The tablet notices its registration is gone and shows "Register again": register it again, it becomes `P01`.
3. To reset **only the tablet** (server data kept): sign in as the owner from "Device settings", open Device setup, tap **Reset this device**. It is blocked while data is unsynced or a shift is open. A new registration gets a new code.
4. Local rehearsal stack: `npm run demo:reset:prod`.

## Troubleshooting

- **502 right after a deploy**: wait for the Railway healthcheck to turn green, then reload.
- **Old version after a deploy**: close and reopen the app; the service worker updates itself.
- **Tablet stuck with unsynced data after a reset**: as a last resort clear the site data in Chrome (Settings, Site settings, the Railway URL, Clear). Those unsynced sales are lost.
- **Offline badge while Wi-Fi is on**: the server is unreachable (uplink down or a deploy in progress); it recovers by itself.
- **Too many login attempts**: wait one minute (the limit is shared across everyone on the demo).

Seed-only device `H01` ("demo history"): it shows as revoked with a "demo history" label in Admin → Devices, and it is the source of the past 21 days of demo sales. Do not reactivate it.
