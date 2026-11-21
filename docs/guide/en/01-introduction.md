# Introduction: what Diyaf is and how to start

## What Diyaf is

Diyaf is a point-of-sale system for restaurants in Saudi Arabia. It runs in the browser and can be installed on a tablet as an app. It covers the whole working day:

- **Point of sale**: the cashier takes the order, sends it to the kitchen, takes payment and prints the receipt.
- **Kitchen display**: the kitchen sees orders the moment they are sent and updates their status.
- **Shifts and cash drawer**: open a shift with a float, record cash movements, close the shift with a count.
- **Back office**: menu, staff, devices, settings and expenses.
- **Reports and accounting**: sales and VAT; the system writes the accounting entries itself.
- **E-invoicing**: every receipt is a simplified tax invoice with a QR code.

The point of sale keeps working if the internet goes down, and sends the sales automatically when the connection returns. Details in [chapter 2](02-cashier.md).

## Roles and permissions

Each staff member has one role. The role decides how they sign in and what they can do.

| Role on screen | Signs in with | What they do |
|---|---|---|
| Owner | Email and password | Everything: menu, staff, devices, settings, reports and accounting |
| Admin | Email and password | Manages menu, staff and devices, and sees every report including accounting |
| Manager | PIN on the device; email and password optional | Works on the POS and approves large discounts, refunds, cash out and closing a shift with a variance with their PIN. With a password: dashboard, reports (not the accounting ones) and expenses |
| Cashier | PIN on the device | Opens the shift, takes orders and payments, prints |
| Kitchen | PIN on the kitchen display | Sees tickets and updates their status |

> A PIN is 4 to 6 digits and only works on a device registered to the restaurant.

## Devices

The restaurant needs two kinds of registered device:

- **POS terminal**: a tablet or computer at the counter. It gets a code like `P01`.
- **Kitchen display**: a screen in the kitchen. It gets a code like `K01`.

The device code matters: invoice numbers start with it, like `P01-000042`, so each device has its own invoice sequence. Details in [chapter 8](08-zatca-e-invoicing.md).

The back office opens in any browser with email and password and does not need a registered device.

## Language, amounts and time

- Arabic is the default language. To switch to English tap **English** at the top of the screen; to switch back tap **العربية**.
- Amounts show the new Saudi Riyal sign ⃁ to the left of the number, like ⃁ 35.00. If the sign is not available the text `35.00 SAR` is shown. In this guide we write amounts as `35.00 SAR`.
- Amounts always have 2 decimals.
- Times use the 12-hour clock: `3:04 PM` or `11:30 AM`.

## Signing in

### Owner or admin

1. Open Diyaf in the browser.
2. On **Admin sign in** enter your **Email** and **Password**.
3. Tap **Sign in**.

The **Dashboard** opens with the navigation menu beside it.

<!-- SCREENSHOT: /login, empty form, en -->

### Staff with a PIN

On a registered device you see **Who is working?**:

1. Pick your name from the list.
2. Type your PIN under **Enter your PIN**.
3. Tap **Sign in**.

Cashiers and managers go to the sell screen; kitchen staff go to the kitchen display. Only staff who can use this device are listed.

<!-- SCREENSHOT: /pin, staff list then PIN pad, en -->

After several wrong PINs, sign-in is locked for a short time and you see **Temporarily locked. Try again in … s**. Wait, then try again.

### Registering a new device (owner or admin)

Each device is registered once:

1. On the new device, open Diyaf and tap **Device settings**.
2. Sign in with email and password.
3. On **Set up this device** type the **Device name** (e.g. Main floor cashier).
4. Choose the **Device type**: **POS terminal** or **Kitchen display**.
5. Tap **Register device**.
6. You see **Device registered with code P01**. Tap **Continue to sign in**.

> After registering, the device needs the internet at least once to download the menu and the staff list. After that it works offline.

<!-- SCREENSHOT: /device-setup, registration form, en -->

## Locking and signing out

- **On the POS**: tap **Lock** when you step away. **Who is working?** comes back and a colleague can sign in with their PIN. Locking does not close the shift, and an unfinished order is saved.
- **Auto-lock**: if nobody touches the POS for 15 minutes it locks itself and shows **Locked after 15 minutes of inactivity**. After your PIN you return to the same screen. The kitchen display never locks itself.
- **Reloading the page** does not sign you out of the POS if you used it in the last 15 minutes. Closing the app or the browser window does end the session.
- **In the back office**: open the user menu and tap **Log out**.

## Screens on different devices

Diyaf behaves like an app: the header and the navigation stay in place and only the content scrolls.

- **Computer and large tablet**: a side menu in the back office. Tap **Collapse menu** or **Expand menu**; the device remembers your choice.
- **Phone**: a row of buttons at the bottom of the screen, with the other pages under **More**. On the sell screen the cart is a bar at the bottom: tap **View cart** to open it. On the kitchen display the three columns become tabs.

## Installing the app on a tablet

1. Open Diyaf in Chrome and sign in once.
2. From the Chrome menu choose **Install app** or **Add to Home screen**.
3. From then on open Diyaf from the new icon.

The installed app opens even without internet.

## What Diyaf does not do in this version

- It does not connect to the card terminal (mada) or any payment device. The cashier records a card payment by hand after completing it on the bank's terminal.
- It does not send invoices to ZATCA's Fatoora platform (Phase 2). See [chapter 8](08-zatca-e-invoicing.md).
- No inventory, recipes or item costing.
- No delivery-app integration and no loyalty programme.
- It prints from the browser only (an 80 mm receipt printer added to the device).
- The screens cover one branch.

## Tips

- Every staff member has their own PIN. Don't share PINs: every order and approval is recorded under the PIN's owner.
- Tap **Lock** whenever you step away; don't wait for the auto-lock.
- Register the devices and test-print a receipt before the first working day.

> **Demo data only**: in the demo data the cashier PIN is `1234`, the manager PIN `2468` and the kitchen PIN `5678`. Never use these PINs in a real restaurant.

## If something goes wrong

- **My name is not on Who is working?**: you have no PIN, or your role does not fit this device. Ask the owner to check the **Staff** page.
- **"No staff on this device yet"**: connect to the internet once so the device can download the staff.
- **"This device was deactivated" or "Register it again"**: the device's registration was removed. Ask the owner to register it again, and do not clear the browser data if unsynced sales are shown. See [chapter 10](10-faq-troubleshooting.md).
- **Too many attempts, wait a moment**: wait a minute, then try again.
