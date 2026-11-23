# FAQ and troubleshooting

## Internet and syncing

### The internet is down. Do I stop selling?

No. Keep taking orders, payments and printing. The device saves everything and sends it automatically when the connection returns. You see **Offline** and the **Pending** counter. See [chapter 2](02-cashier.md).

### The internet is back but the counter hasn't gone down.

Wait a moment. The device retries by itself within seconds, about 30 seconds at most. If **Sync failed** shows, tap the indicator to see why, then **Retry**.

### It says "Offline" but the Wi-Fi works.

The device can't reach the server, either because the router's internet line is down or because the server is being updated. It reconnects by itself.

### Why are a device's sales missing from the reports?

Reports only include what has reached the server. Get that device online until its **Pending** counter is zero.

## Signing in and devices

### I forgot my PIN.

Ask the owner to set a **New PIN** for you on the **Staff** page.

### I see "This device was deactivated".

The device's registration was removed. If it also says unsynced sales are stuck on this device, never clear the browser data, and contact your admin. Otherwise register the device again with **Register this tablet again (admin)**.

### Why is my device no longer P01?

Every new registration gets a new code, so invoice numbers never repeat. This is normal.

### Why can't I open the POS on my phone?

The POS, PIN sign-in, device setup and the kitchen display need a tablet or a computer: the menu, cart and payment, and the kitchen tickets, need a large screen, and sales are taken only on a device registered to the restaurant. On a phone you see **The POS needs a tablet or a computer**. Owners, admins and managers get the **Open back office** button, so they can still check sales and reports and add expenses from their phone. Nothing is lost: orders and the open shift stay saved and keep being sent. See "Supported devices" in [chapter 1](01-introduction.md).

### My laptop shows "The POS needs a tablet or a computer".

The cause: Diyaf recognises a phone by the **shortest side of the screen**; if it is under 600 points, it treats the device as a phone. A laptop with very high **display scaling** (for example a 1080p screen at 200% Windows scaling), or a strongly zoomed browser, looks like a small phone screen to the system.

The fix:

1. Lower the Windows display scaling: **Settings → Display → Scale**, choose 125% or lower (100% on a small laptop).
2. Or reset the browser zoom with **Ctrl+0**.
3. Reopen the page.

Nothing is lost: orders and the open shift stay saved. See "Supported devices" in [chapter 1](01-introduction.md).

### The screen locked by itself.

That's the auto-lock after 15 minutes without use. Enter your PIN and you return to the same screen; the order you were on is saved.

## Branches

### Why can't my branch manager edit the menu?

Because the menu and its prices are shared by all branches, so any change they made would change the other branches too. Only the owner edits it. A branch manager can hide an item or category in their branch by turning off **Available in** the branch. See [chapter 11](11-branches.md).

### A cashier can't sign in on this tablet.

**Who is working?** lists only the staff of the device's branch, plus staff set to **All branches**. Check the **Branch** column in **Devices** and **Staff**: are the device and the cashier in the same branch? If the owner just changed the cashier's branch, get the device online and wait a minute. See [chapter 11](11-branches.md).

### How do I close a branch?

A branch isn't deleted, it is deactivated. Close its devices' shifts with a Z report, wait until the **Pending** counter is zero, then deactivate it in **Branches**. You don't need to revoke its devices or deactivate its staff: deactivating the branch blocks them automatically. Its history stays in the reports. Full steps in [chapter 11](11-branches.md).

## Suspended account, deactivated branch, and temporary passwords

### The tablet shows "This account is suspended".

The Diyaf team has suspended your restaurant's account. The screen says: "Access to this restaurant account has been suspended. Please contact Diyaf support to restore it." While it is suspended nobody can sign in, neither on the devices nor in the back office, and no selling is possible.

- **Your data is not deleted.** All sales, reports and entries are kept.
- **The sales on the device are safe on it.** If it holds sales that haven't been uploaded, the screen shows how many are **waiting to upload**, with a note that they are safe on this device; they upload by themselves after the account is reactivated. Otherwise it shows "Nothing was deleted. Your data is safe and returns as soon as access is restored." Don't clear the browser data and don't reset the device.
- **What to do?** The owner contacts the Diyaf team. After reactivation the device works again by itself within about a minute, or straight away with **Check again**. If you tap it while the account is still suspended, or with no connection, you see "Still blocked, or no connection. Try again in a moment."

A device that was offline at the time of the suspension keeps selling until its connection returns, then shows the same screen; its sales stay saved until reactivation.

<!-- SCREENSHOT: /pos, tablet, access blocked screen "This account is suspended" with sales waiting, en -->

### The back office shows a page saying the account is suspended.

Same cause: the restaurant's account was suspended. If you were in the back office at the time, Diyaf takes you to the **This account is suspended** page at your next step. When you try to sign in, the sign-in page shows "This account is suspended. Contact Diyaf support." After reactivation tap **Sign in again**.

<!-- SCREENSHOT: /blocked/tenant-suspended, en -->

### The device shows "This branch is deactivated", or I can't sign in because my branch is deactivated.

The owner has deactivated this branch. The device shows "This branch is no longer active. Ask the account owner to reactivate it.", and signing in with a password shows "Your branch is deactivated. Ask the account owner to reactivate it." The branch's staff can't sign in and its devices stop; other branches and the owner are not affected. The sales on the device are safe on it and are sent after the branch is reactivated. If the deactivation was a mistake, ask the owner to **Reactivate branch**. If you will work in another branch, ask them to move you to it. See "Deactivating a branch" in [chapter 11](11-branches.md).

### My temporary password has expired.

The temporary password the Diyaf team sends the owner is valid for 72 hours, and you replace it with your own password at the first sign-in. If signing in shows "Your temporary password has expired. Ask for a new one.", ask the Diyaf team for a new temporary password. When the new one is issued, the old one stops working. Sign in with it within 72 hours and change it straight away. See "First sign-in with a temporary password" in [chapter 5](05-back-office.md).

### After signing in, Diyaf asks me to change my password and won't open any other page.

This is a first sign-in with a temporary password. The back office won't open until you choose your own password. Enter the temporary password in **Temporary password**, then your new password twice, and tap **Change password**. See [chapter 5](05-back-office.md).

## Orders and payment

### I made a mistake on an item already sent to the kitchen.

A sent line can't be edited. Remove it, add the right line, then tap **Send to kitchen** again.

### The guest wants to pay two ways.

Use a split payment: **Add card**, then **Add cash**. See [chapter 2](02-cashier.md).

### I tapped "Card · remaining amount" but the bank's terminal declined the card.

Don't tap **Confirm payment**. Remove the card row and choose another method. If you already confirmed by mistake, **Refund** the invoice with manager approval, then take payment again.

### Can I refund part of an order?

No. Refunds are full only in this version. Refund the whole order, then ring up a new order with the items the guest is keeping.

### I want to refund yesterday's invoice.

**Sales** lists the current shift's invoices only, so an invoice from an earlier shift can't be refunded from there in this version. Talk to your manager.

### Why was the manager PIN needed for a small discount?

Because all the discounts on the order together went over the limit in Settings (10% of the order value by default).

## Shift and cash

### I can't close the shift.

Some orders are open, on hold or awaiting payment. Tap **View orders**, then finish or cancel them.

### Why can't I see the expected amount in the drawer?

Because the count is blind: you count first, then the expected amount appears. It keeps the count honest. A manager can see the expected cash in the **X report**.

### The variance is short 5.00 SAR. What do I do?

Count the cash again calmly. If the difference remains, the manager closes the shift with their PIN, and the variance is recorded in the books and on the Z report with the approver's name.

## Printing

### The receipt prints at the wrong width or too small.

In the print window: paper size **80 mm roll**, margins **None**, scale **100%**. If it still happens, set the paper size in the printer's app on the device.

### How do I print a second copy of a receipt?

In **Sales** tap **Receipt**, then **Reprint**. It prints with **نسخة / COPY** on it.

## Numbers and reports

### Why is "Today's net sales" different from the cash in the drawer?

Net sales include card payments and subtract refunds. The drawer also holds the float, cash in and cash out.

### Why is a sale after midnight in yesterday's report?

Reports follow the shift's business day, the day it was opened. See [chapter 6](06-reports-dashboard.md).

### Why does "Card settlements receivable" keep growing?

This version does not record the bank paying in card sales. Record the monthly card fees as an expense paid from Bank so the profit stays right. See [chapter 7](07-accounting.md).

### Does Diyaf send invoices to ZATCA?

No. It prints the QR code Phase 1 requires and stores the data Phase 2 needs, but it does not send invoices to the Fatoora platform. See [chapter 8](08-zatca-e-invoicing.md).

## The Ask Diyaf assistant («اسأل ضياف»)

### I don't see the Ask Diyaf button.

The assistant is only for the owner, branch managers and managers, in the back office. If you have one of those roles and the button isn't there, the assistant is not turned on for your restaurant. The owner asks the Diyaf team to turn it on. See [chapter 12](12-assistant.md).

### The assistant's answer looks wrong.

Open the matching report, such as **Sales summary** or **Sales by item**, and choose the period and branch the assistant named in its answer. Note that "this week" starts on Sunday, and that sales from offline devices don't show until their **Pending** counter is zero. The report is the reference. See "Where do the answers come from?" in [chapter 12](12-assistant.md).

### I see "This month's assistant allowance is used up".

Your restaurant has used this month's assistant allowance. The assistant and the daily insight come back by themselves on the date shown, the first of next month. To resume sooner, the owner asks the Diyaf team to raise the allowance. Reports and the dashboard work as usual.

### The assistant won't take my question and says "The assistant needs an internet connection."

The assistant needs internet. Wait until the connection returns, then ask. The POS is not affected and keeps selling without internet.

### Does the assistant send my staff's names or my customers' details?

No. It sends your question text, summed-up figures, item, category and branch names, and device codes only. But what you type in the question is sent as it is, so don't put people's names or private details in it. Full details in "What data is sent, and where?" in [chapter 12](12-assistant.md).

### Why won't the assistant answer about profit, or compare the branches?

The assistant follows the report permissions. A branch manager sees their own branch only, so it doesn't compare branches for them. A manager (without the Admin role) can't see **Profit and loss**, so the assistant doesn't answer profit questions for them.

## When should I contact support?

- If the **Trial balance** is not balanced.
- If **Sync failed** keeps coming back after **Retry**.
- If you see **The invoice number does not match this device** or **The order totals do not add up**.
- If unsynced sales are stuck on a deactivated device.

And when should the owner contact the **Diyaf team**? If the restaurant's account is suspended, if the temporary password has expired, or if the owner has forgotten their password.
