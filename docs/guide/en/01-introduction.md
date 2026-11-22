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

The back office opens in any browser with email and password, on a phone too, and does not need a registered device. Register only tablets and computers: a phone can't be registered as a device. See "Supported devices" below.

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
5. If your restaurant has more than one branch, choose the **Branch** the device will work in. (A branch manager doesn't see this choice: the device is registered to their branch.)
6. Tap **Register device**.
7. You see **Device registered with code P01**. Tap **Continue to sign in**.

> After registering, the device needs the internet at least once to download the menu and the staff list. After that it works offline.

> Register the device on the tablet or computer itself. **Set up this device** does not open on a phone.

<!-- SCREENSHOT: /device-setup, registration form, en -->

## Locking and signing out

- **On the POS**: tap **Lock** when you step away. **Who is working?** comes back and a colleague can sign in with their PIN. Locking does not close the shift, and an unfinished order is saved.
- **Auto-lock**: if nobody touches the POS for 15 minutes it locks itself and shows **Locked after 15 minutes of inactivity**. After your PIN you return to the same screen. The kitchen display never locks itself.
- **Reloading the page** does not sign you out of the POS if you used it in the last 15 minutes. Closing the app or the browser window does end the session.
- **In the back office**: open the user menu and tap **Log out**.

## Supported devices

| Screen | Phone | Tablet | Computer |
|---|---|---|---|
| Back office (dashboard, reports, expenses, menu, staff, settings) and this guide | Yes | Yes | Yes |
| POS (sell screen, shift, receipts) | No | Yes | Yes |
| PIN sign-in (**Who is working?**) and device setup | No | Yes | Yes |
| Kitchen display | No | Yes | Yes |

Owners and managers can check sales and reports and add expenses from their phone. On a phone, wide report tables scroll sideways inside their own box, and the page itself stays in place.

### Why the POS and the kitchen display need a tablet

The sell screen (menu, cart and payment) and kitchen tickets that are read from a distance need a large screen. Sales are also taken on a device registered to the restaurant, not on a personal phone. That is why a phone can't be registered and never gets a device code.

### What you see if you open them on a phone

The title **The POS needs a tablet or a computer** (or **The kitchen display needs a tablet or a computer**) appears. Under it:

- **Owner, admin or manager**: **On a phone you can use the back office: reports, expenses and the menu.** and the **Open back office** button. If you signed in with your PIN, it also says **You'll sign in to the back office with your email and password.**: the button takes you to **Admin sign in**, and there is a **Lock** button too.
- **Cashier or kitchen staff**: **Use the restaurant's tablet for this screen.** and the **Lock** button (or **Log out**).
- **Nobody signed in**: the **Back office sign-in** button.

The message can't be skipped on a phone.

Diyaf knows a phone by the size of its screen, not by the size of the window, so a laptop or a tablet is never treated as a phone.

### A small tablet held upright, or a narrow window

When the screen is too narrow for the POS or the kitchen display, they show **This screen needs more width** and **Turn the device to landscape or make the window wider. Nothing you entered is lost.** This happens on a small tablet held upright (portrait), on a tablet showing two apps side by side (split screen), or on a computer when the browser window is made narrow. Turn the tablet sideways, close the split screen or widen the window, and the screen comes back exactly as it was. PIN sign-in and device setup work in a narrow window too, and larger tablets work either way.

### Nothing is lost

The message only covers the screen. The order you were on, the open shift and the sales waiting to be sent all stay saved on the device, and the device keeps sending them whenever the internet is available.

## Screens on different devices

Diyaf behaves like an app: the header and the navigation stay in place and only the content scrolls.

- **Computer and large tablet**: a side menu in the back office. Tap **Collapse menu** or **Expand menu**; the device remembers your choice.
- **Phone**: in the back office, a row of buttons at the bottom of the screen, with the other pages under **More**. The POS and the kitchen display don't open on a phone (see "Supported devices" above).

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
- No different prices per branch: the menu and its prices are the same in every branch. See [chapter 11](11-branches.md).

## Tips

- Every staff member has their own PIN. Don't share PINs: every order and approval is recorded under the PIN's owner.
- Tap **Lock** whenever you step away; don't wait for the auto-lock.
- Register the devices and test-print a receipt before the first working day.
- Owners and managers: use your phone for the back office (reports, expenses, menu) and leave selling to the counter tablet.
- Use the POS and kitchen tablets in landscape (sideways), and keep the browser window wide on a computer.

> **Demo data only**: in the demo data the cashier PIN is `1234`, the manager PIN `2468` and the kitchen PIN `5678`. Never use these PINs in a real restaurant.

## If something goes wrong

- **My name is not on Who is working?**: you have no PIN, your role does not fit this device, or you belong to a different branch from this device. Ask the owner to check the **Staff** page. See [chapter 11](11-branches.md).
- **"No staff on this device yet"**: connect to the internet once so the device can download the staff.
- **"This device was deactivated" or "Register it again"**: the device's registration was removed. Ask the owner to register it again, and do not clear the browser data if unsynced sales are shown. See [chapter 10](10-faq-troubleshooting.md).
- **Too many attempts, wait a moment**: wait a minute, then try again.
- **"The POS needs a tablet or a computer"** or **"The kitchen display needs a tablet or a computer"**: you opened the POS, PIN sign-in, device setup or the kitchen display on a phone. Use the restaurant's tablet or a computer. Nothing is lost.
- **"This screen needs more width"**: turn the tablet sideways, close the split screen, or widen the browser window on a computer. Nothing is lost.
