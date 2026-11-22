# Branches

This chapter is for the owner and the branch manager, with what a manager needs too. It explains how Diyaf runs a restaurant with more than one branch: what the branches share, what belongs to each branch, who sees what, and how each branch's figures and the whole business's figures show in the reports and the books.

The demo data has two branches: **Riyadh Branch** (code B01) and **Jeddah Branch** (code B02).

## What all branches share, and what belongs to each branch

The restaurant is one business with branches. Some details are the same for the whole business; others are kept per branch.

| One for the whole business | Per branch |
|---|---|
| The business name and logo | The branch name in Arabic and English |
| The **VAT number** | The address and phone number |
| The **Commercial registration (CR)**, printed on every branch's receipt | Tables and areas |
| The receipt footer and the discount limit for manager approval | Item availability: an item or category can be hidden in a given branch |
| The menu: categories, items, prices and modifiers | Devices (POS terminals and kitchen displays) |
| Kitchen stations | Staff tied to the branch |
| The chart of accounts | Shifts, sales, invoices, expenses and journal entries |

## Who can do what

| Task | Owner (all branches) | Branch manager (e.g. the Jeddah manager) | Manager with a password |
|---|---|---|---|
| Switch between branches and **All branches** | Yes | No, sees their branch only | Only if not tied to a branch |
| Add, deactivate and reactivate a branch | Yes | No | No |
| Edit branch details (name, address, phone) | Any branch | Their branch only | No |
| Edit the menu, prices, modifiers and kitchen stations | Yes | No, view only | No |
| Hide an item or category in a branch | Any branch | Their branch only | No |
| **Settings** (VAT number, logo, footer, discount limit) | Yes | Not shown | No |
| Tables, staff and devices | Any branch | Their branch only | No |
| Dashboard, reports and expenses | Each branch, and **All branches** combined | Their branch only, including the accounting reports | Their branch if tied to one, otherwise all branches; no accounting reports |
| **Opening balances** | Any branch | Their branch only | No |

In Diyaf a **branch manager** is a staff member with the **Admin** role who is tied to one branch. They run their branch fully from the back office, but can't change what the branches share. An admin who is not tied to a branch is treated like the owner.

## Choosing the branch at the top of the back office

When the restaurant has two or more active branches, the owner sees a branch choice in the back office header.

1. Tap the branch name at the top of the screen.
2. Choose **All branches**, or one branch such as **Jeddah Branch**.

What you will see: the pages follow your choice, so the dashboard, reports, expenses, staff and devices show the chosen branch, or all branches combined. The device remembers your choice for next time.

- On a phone the branch name shows small at the top of the screen. Tap it and the list of branches opens from the bottom of the screen.
- Some pages work on one branch only, such as **Tables**. If your choice is **All branches**, the page asks you to **Choose a branch**.
- A branch manager, and a manager tied to a branch, don't get the list. They see their branch name only, and can't change it.
- When the restaurant has only one active branch, no branch choice is shown and the screens stay as they were.

<!-- SCREENSHOT: /admin, owner, branch switcher open (All branches / Riyadh Branch / Jeddah Branch), en -->

## Adding a new branch

Only the owner does this.

1. Open **Branches** in the side menu (after **Devices**).
2. Tap **New branch**.
3. Enter the **Branch name (Arabic)** and **Branch name (English)**.
4. Enter the address: **Street**, **District**, **City**, **Building number**, **Postal code**, **Additional number**, then the **Phone**.
5. Tap **Save**.

What you will see: the branch appears in the list with a code the system gives it, such as `B03`, and the **Active** badge. The code never repeats and is never reused, even if the branch is deactivated later.

After adding the branch, set it up in this order:

1. Choose the new branch at the top of the screen.
2. Add its areas and tables in **Tables**.
3. Add the branch's staff in **Staff**, choosing this branch for them.
4. Register the branch's tablets (see "Devices" below).
5. Hide the items this branch doesn't serve (see "One menu" below).
6. Enter the branch's **Opening balances** before its first sale (see [chapter 7](07-accounting.md)).

<!-- SCREENSHOT: /admin/branches, owner, list with B01 and B02 and the active badges, en -->

## Editing branch details

1. Open **Branches**.
2. Tap **Edit** next to the branch. A branch manager sees their branch's form straight away.
3. Change what you need, then tap **Save**.

The address used to be on the **Settings** page and is now on the **Branches** page. **Settings** keeps the business details only, with a link to **Branches**.

When does the change reach the receipt? The branch's devices pick up the new details by themselves within about a minute while they are online. A device that is offline picks them up when its connection returns, and prints the old details until then.

<!-- SCREENSHOT: /admin/branches, edit form of Jeddah Branch, en -->

## What each branch's receipt prints

| On the receipt | Where it comes from |
|---|---|
| The branch name, address and phone | The branch details |
| **CR No.** | The business CR, the same for every branch |
| The business name, logo and **VAT No.** | The business details, the same for every branch |
| The QR code | The business name and VAT number, then the invoice date, total and VAT |

Example from the demo: a **Jeddah Branch** receipt and a **Riyadh Branch** receipt both print CR `1010000000` and the same VAT number. Only the branch name, address and phone differ.

### Why is the VAT number the same for every branch?

The branches are not separate companies. Under ZATCA's rules, all the branches of a company or establishment form one taxable person: ZATCA issues one tax number to the legal entity, and it covers all its branches and CRs. So:

- Every receipt from every branch carries the same VAT number, and so does the QR code.
- The VAT on every branch's sales and purchases goes into one VAT return for the business (see "The VAT return" below).
- If your "branches" are in fact separate companies, each one registers for VAT on its own and needs its own Diyaf account.

Invoice numbers never repeat across branches, because each device has its own sequence and a code that is unique across the whole business. For example, if Riyadh has device `P01`, the first device registered in Jeddah gets `P02`. See [chapter 8](08-zatca-e-invoicing.md).

### Does each branch need its own CR?

No. Since the Commercial Registration Law took effect on 3 April 2025, one company CR covers every branch. Diyaf prints it on every branch's receipt. You enter it once, in **Settings**; the branch form has no CR field.

<!-- SCREENSHOT: receipt printed on a Jeddah Branch POS, showing branch name and CR 1010000000, en -->

## One menu, and item availability per branch

All branches share one menu: the same categories, items, prices and modifiers. You edit it once and the change applies in every branch. That is why only the owner edits the menu.

The price is the same in every branch. For example **Lamb Chops** at 68.00 SAR in Riyadh and in Jeddah: 59.13 SAR net and 8.87 SAR VAT.

But a branch may not serve a certain item, so you hide it in that branch only.

### Hiding an item or category in a branch

1. Choose the branch at the top of the screen, e.g. **Jeddah Branch**.
2. Open **Menu**.
3. Next to the item (or category), turn off **Available in Jeddah Branch**.

What you will see:

- Hidden items disappear from that branch's POS within about a minute if the device is online, or when its connection returns if it is offline.
- Nothing changes in the other branches.
- Hiding a category hides all its items in that branch.
- An item that was already in the cart or in a held order stays, and the order can still be finished and paid.
- The kitchen display is not affected.
- When the choice at the top is **All branches**, the availability switches are hidden and a note asks you to pick a branch.

To bring the item back, turn **Available in Jeddah Branch** on again.

In the demo, the **Family Meals** category and the **Lamb Chops** item are unavailable in Jeddah and available in Riyadh.

### "Active" versus "Available in" a branch

| | **Active** on the item form | **Available in** a branch |
|---|---|---|
| Where it applies | Every branch | One branch |
| Who changes it | The owner | The owner, and a branch manager for their branch |
| When to use it | An item no longer sold anywhere in the restaurant | An item one branch doesn't serve, or that ran out today in one branch |

A branch manager sees the menu but can't edit it; they can hide and show items in their branch.

<!-- SCREENSHOT: /admin/menu, Jeddah Branch selected, Lamb Chops with "Available in Jeddah Branch" off, en -->

## Tables, staff and devices

### Tables

Each branch has its own areas and tables. Choose the branch at the top of the screen, then open **Tables**. A table name is unique within the branch and can repeat in another branch. In the demo, Jeddah's tables are J1 to J10.

### Staff

When adding or editing a staff member, the owner chooses the **Branch**: one branch, or **All branches**.

- A staff member tied to a branch sees that branch only. A cashier's name shows only on their own branch's devices.
- A staff member set to **All branches** shows on every branch's devices, e.g. a supervisor who moves between branches.
- The owner always covers all branches.
- A branch manager adds staff to their own branch only, and doesn't see the branch choice.

With **All branches** chosen at the top, the **Staff** page shows a **Branch** column.

### Devices

Each device is registered to one branch. When registering (see [chapter 1](01-introduction.md)) the owner sees a **Branch** choice on **Set up this device**; the suggested branch is the one chosen at the top of the back office. A branch manager registers the device to their own branch directly.

- The device shows only its branch's tables, staff and the items available there.
- Shifts and sales belong to the device's branch.
- A kitchen display shows only its branch's orders.
- A device can't be moved to another branch. To move it, close its shift, make sure the **Pending** counter is zero, then use **Reset this device** and register it again in the other branch. It will get a new code.

<!-- SCREENSHOT: /device-setup, owner, Branch select showing Riyadh Branch and Jeddah Branch, en -->

## Sales and reports: each branch, and the whole business

### Dashboard

With **All branches** chosen, the dashboard shows the whole business, with a **By branch** card under it: today's net sales, orders and open shifts for each branch. At a glance you see which branch is selling most today.

With one branch chosen, the dashboard shows that branch only, and the branch card is not shown.

<!-- SCREENSHOT: /admin, owner, All branches, per-branch card with Riyadh Branch and Jeddah Branch, en -->

### Reports

Every report follows the choice at the top. Example for one day: a 63.00 SAR sale in Riyadh (Chicken Kabsa, Cheese Kunafa and Laban) and a 41.00 SAR sale in Jeddah (Chicken Kabsa 35.00 and Laban 6.00). The **Sales summary** shows:

| | Riyadh Branch | Jeddah Branch | All branches |
|---|---|---|---|
| Net sales (incl. VAT) | 63.00 SAR | 41.00 SAR | 104.00 SAR |
| VAT | 8.22 SAR | 5.35 SAR | 13.57 SAR |
| Net excl. VAT | 54.78 SAR | 35.65 SAR | 90.43 SAR |

The **All branches** figure is always the sum of the branches. **Print A4** writes the branch name, or **All branches**, in the page header.

## The books per branch

### Every entry belongs to one branch

Every event in Diyaf (sale, refund, cash movement, cash variance, expense) is posted as an entry tagged with the branch where it happened. Each entry balances on its own. The result:

- Each branch has its own **Trial balance**, balanced on its own, and its own **Profit and loss**.
- The **All branches** trial balance is the sum of the branches' trial balances, and it is balanced too.
- The chart of accounts is shared, but account balances such as "Main cash box" and "Bank" show per branch.

Example: a card sale in Jeddah Branch of 41.00 SAR (Chicken Kabsa 35.00 + Laban 6.00). VAT is worked out per line: 4.57 + 0.78 = 5.35 SAR. Jeddah Branch's books get:

| Account | Debit | Credit |
|---|---|---|
| 1103 Card settlements receivable (mada/cards) | 41.00 | |
| 4101 Sales revenue | | 35.65 |
| 2101 VAT output (payable) | | 5.35 |
| **Total** | **41.00** | **41.00** |

### Expenses per branch

Every expense is recorded for one branch. When recording an expense the owner chooses the **Branch**; the suggested one is the branch chosen at the top of the screen. A branch manager records the expense for their own branch directly. With **All branches** chosen, the expenses list shows a **Branch** column.

Example: Jeddah Branch rent of 6,000.00 SAR including VAT, paid from the bank. VAT = 6,000.00 × 15 ÷ 115 = 782.61 SAR, net 5,217.39 SAR:

| Account | Debit | Credit |
|---|---|---|
| 5202 Rent | 5,217.39 | |
| 1105 VAT input (recoverable) | 782.61 | |
| 1104 Bank | | 6,000.00 |
| **Total** | **6,000.00** | **6,000.00** |

> This version does not split one expense across branches. If a bill covers both branches (e.g. the accountant's fee), record it in one branch, or record it as two expenses with each branch's share. Agree on one way with your accountant and stick to it.

### Opening balances per branch

In the demo each branch has its own opening entry:

| Account | Riyadh: debit | Riyadh: credit | Jeddah: debit | Jeddah: credit |
|---|---|---|---|---|
| 1102 Main cash box | 10,000.00 | | 5,000.00 | |
| 1104 Bank | 50,000.00 | | 30,000.00 | |
| 3101 Capital and opening balances | | 60,000.00 | | 35,000.00 |

And under **All branches**: main cash box 15,000.00, bank 80,000.00 and capital 95,000.00 SAR.

For a new branch, you enter its opening balances yourself on the **Opening balances** page, or (for the owner) with the **Opening balances** button next to the branch on the **Branches** page, which shows for active branches only. Enter them before the branch's first sale, because after that they change only through a correction with a reason. Steps and examples in "Opening balances" in [chapter 7](07-accounting.md).

### Jeddah Branch trial balance: an example

After the opening entry, the card sale (41.00) and the rent (6,000.00):

| Account | Closing debit | Closing credit |
|---|---|---|
| 1102 Main cash box | 5,000.00 | |
| 1103 Card settlements receivable (mada/cards) | 41.00 | |
| 1104 Bank | 24,000.00 | |
| 1105 VAT input (recoverable) | 782.61 | |
| 2101 VAT output (payable) | | 5.35 |
| 3101 Capital and opening balances | | 35,000.00 |
| 4101 Sales revenue | | 35.65 |
| 5202 Rent | 5,217.39 | |
| **Total** | **35,041.00** | **35,041.00** |

Bank: 30,000.00 − 6,000.00 = 24,000.00. The trial balance is **Balanced** for Jeddah Branch on its own, and with **All branches** chosen it is added to Riyadh Branch's and stays balanced.

> If in real life both branches share one bank account, each branch's "Bank" balance is that branch's share of the movements, and the figure that matches the bank statement is the **All branches** balance.

### The VAT return

All branches are one taxable person with one VAT number, so the business files one VAT return covering every branch, never one per branch. Open the **VAT return** with **All branches** chosen when preparing it. Each branch's own report helps you see that branch's share.

Example for a month (illustrative figures):

| | Riyadh Branch | Jeddah Branch | All branches |
|---|---|---|---|
| Net output VAT | 17,550.00 | 6,000.00 | 23,550.00 |
| Input VAT (purchases with VAT) | 8,550.00 | 1,350.00 | 9,900.00 |
| **Net VAT due** | **9,000.00** | **4,650.00** | **13,650.00** |

Diyaf does not file the return. The figure you take to ZATCA's portal is the **All branches** column. See [chapter 7](07-accounting.md).

## Deactivating (closing) a branch

A branch is never deleted. Why? Because it has invoices and entries that must stay on record for review. So a branch is deactivated, and its full history stays in the reports.

### What happens when you deactivate a branch?

Deactivating a branch stops work in it straight away, and deletes nothing:

| Who / what | After deactivation |
|---|---|
| The branch's staff (cashiers, kitchen, managers and the branch manager) | Can't sign in, neither with a PIN on the devices nor with a password in the back office. They see a message that the branch is deactivated |
| The branch's devices (POS terminals and kitchen displays) | Stop and show the **This branch is deactivated** screen; no selling is possible on them |
| Unsent sales on the branch's devices | Stay saved on the device, and are sent by themselves after the branch is reactivated |
| The owner, and staff set to **All branches** | Not affected in the back office; they still see the deactivated branch's reports |
| Other branches and their devices | Not affected |
| The branch's data: sales, entries and reports | Stay as they are, and stay in the **All branches** figures for the periods when it was open |

You don't need to revoke the branch's devices or turn off **Active** for its staff: deactivating the branch blocks them automatically. In fact, **don't revoke the devices** if you might reopen the branch: revoking a device is permanent, while a device you leave alone starts working again by itself when the branch is reactivated.

### Before deactivating

Only the owner does this.

1. **Record the branch's last expenses**: you can't record an expense for a deactivated branch.
2. **Close every open shift** on the branch's devices with a Z report. The system refuses to deactivate while a shift is open.
3. **Make sure the Pending counter is zero** on every device. This is not required, but it matters: sales that haven't been sent won't show in the reports until you reactivate the branch.
4. **Staff who will work in another branch**: move them to it in **Staff**, otherwise they are blocked along with the branch.
5. **A device you will use in another branch**: do it now, before deactivating. On the device tap **Reset this device**, then register it in the other branch. It will get a new code.

Why do only open shifts block deactivation? Because closing a shift needs the device, and the device stops when the branch is deactivated, so no shift is left open with no way to close it.

### Steps to deactivate

1. Open **Branches**.
2. Tap **Deactivate branch** next to the branch.
3. Read the **Deactivate branch** dialog. It shows:
   - That the branch will be hidden from the branch switcher and can't get new devices or staff, while its reports and records stay as they are.
   - A warning: "Its staff will not be able to sign in and its tablets will stop selling until you reactivate the branch. Nothing is deleted."
   - How many of the branch's tablets will be blocked.
   - A line for each device that may hold sales not yet uploaded: either how many operations it hasn't uploaded yet, or "no recent report, it may hold sales that were not uploaded" if it hasn't been in touch for more than 10 minutes. Under them: "Unsynced sales stay on the tablet and upload after you reactivate the branch."
4. Tap **Deactivate branch** in the dialog to confirm, or **Cancel** to back out.

What you will see afterwards:

- **Branch deactivated** appears.
- The branch stays on the **Branches** page with the **Inactive** badge.
- It disappears from the branch choice at the top of the screen.
- No device, staff member, area or expense can be added to it, and its opening balances can't be changed.
- The branch's online devices show the **This branch is deactivated** screen within moments. A device that is offline keeps selling until its connection returns, then stops; its sales stay saved on it until the branch is reactivated.

<!-- SCREENSHOT: /admin/branches, owner, deactivate dialog for Jeddah Branch with the device warning (P02 with pending sales), en -->

### What the cashier sees on a deactivated branch's device

A screen covers the POS (or the kitchen display) with:

- The title **This branch is deactivated**, and under it "This branch is no longer active. Ask the account owner to reactivate it."
- How many sales are **waiting to upload**, with a note that they are safe on this device. If no sales are waiting, it shows "Nothing was deleted. Your data is safe and returns as soon as access is restored."
- A **Check again** button.

No selling is possible while this screen shows. Don't clear the browser data and don't reset the device: the waiting sales exist only on it.

<!-- SCREENSHOT: /pos, Jeddah Branch tablet, access blocked screen "This branch is deactivated" with 2 sales waiting, en -->

### Reactivating the branch

1. Open **Branches**.
2. Tap **Reactivate branch**.

What you will see:

- **Branch reactivated** appears.
- The branch is back in the branch choice at the top of the screen, and its staff can sign in again.
- The branch's devices unlock by themselves within about a minute, or straight away if the cashier taps **Check again**. The device first sends the sales that were waiting, then carries on, and the order that was in the cart is still there.

Example: Jeddah Branch device `P02` was offline when the branch was deactivated, with two unsent sales: Chicken Kabsa and Laban for 41.00 SAR, and table J3's order for 63.00 SAR. Together, 104.00 SAR is missing from the reports while the branch is deactivated. After reactivation the device sends them, and the 104.00 SAR shows in the reports of the business day they were sold on, not the day of reactivation. So an earlier day's figures may change after reactivation, and that is correct.

### When does the system refuse to deactivate?

The refusal shows inside the **Deactivate branch** dialog:

- "You cannot deactivate the last active branch": the branch is the business's last active branch.
- "Close the … open shifts of this branch first, then deactivate it.", with the number of shifts: close them with a Z report, then try again. If a cashier closed their shift on a device that was offline, the system still sees it open until the device connects and sends the close, so get it online and wait until the **Pending** counter is zero.

<!-- SCREENSHOT: /admin/branches, owner, deactivate refused because of open shifts, en -->

## What branches don't do in this version

- No different prices per branch. The price is the same everywhere.
- No VAT number per branch. The VAT number belongs to the business.
- A staff member can't be tied to two branches: it is one branch or **All branches**.
- A device can't move to another branch without registering it again.
- One expense can't be split across branches.
- A branch can't be deleted, only deactivated.
- Deactivating doesn't close the branch's shifts for you. Close them on the devices first.
- No inventory and no stock transfers between branches.

## FAQ

### Why can't my branch manager edit the menu?

Because the menu is shared by all branches. If the Jeddah manager changed an item's price, the price would change in Riyadh too. So only the owner edits the menu, prices and modifiers. A branch manager can hide any item or category their branch doesn't serve, or that ran out today, by turning off **Available in** their branch. For a new item or a new price, they ask the owner.

### A cashier can't sign in on this tablet.

**Who is working?** lists only the staff of the device's branch, plus staff set to **All branches**. The likely causes:

1. **The tablet is registered to another branch.** In **Devices**, choose **All branches** and look at this device's **Branch** column.
2. **The cashier is tied to another branch.** In **Staff**, look at the **Branch** column. The owner can change their branch, or set them to **All branches** if they work in more than one branch.
3. **The change hasn't reached the tablet yet.** The tablet needs the internet to receive a branch or PIN change. Get it online and wait a minute.
4. **The cashier has no PIN, or their account is not active.** Check the **Staff** page.

### How do I close a branch?

Don't delete it: deactivate it in **Branches** after closing its devices' shifts. You don't need to revoke its devices or deactivate its staff: deactivating the branch blocks them automatically. The full steps are in "Deactivating a branch" above. The branch's history stays in the reports, and you can reactivate it whenever you like.

### A cashier says their device shows "This branch is deactivated".

The owner deactivated this device's branch. The sales on the device are safe. If the deactivation was a mistake, reactivate the branch in **Branches**; the device works again within about a minute, or straight away with **Check again**. See "Deactivating a branch" above.

### Why don't I see the branch choice at the top of the screen?

Either the restaurant has only one active branch, or you are tied to one branch, so you see your branch name only, without a list.

### The dashboard figures are lower than I expected.

Look at the choice at the top of the screen: you may have one branch chosen instead of **All branches**. Also make sure every branch's devices are online with the **Pending** counter at zero.

## Tips

- Display the VAT registration certificate in every branch, as ZATCA requires.
- Tie each cashier to their branch; keep **All branches** for supervisors who move between branches.
- Use **Available in** a branch for something that ran out in one branch, and **Active** for something stopped in the whole restaurant.
- Always prepare the VAT return from **All branches**.
- Compare **Profit and loss** between branches every month to see which branch earns more, and why.
- Before deactivating a branch, wait until the **Pending** counter is zero on all its devices, so its reports are complete.
- Don't revoke the devices of a branch you might reopen. Deactivating the branch is enough, and the devices come back by themselves on reactivation.

## If something goes wrong

- **This is outside your branch**: you tried to open another branch's data while tied to one branch. This is expected.
- **Only a tenant-wide admin can edit business details**: the business details are edited by the owner.
- **A refusal when editing the menu, modifiers or stations**: you are a branch manager and these are shared. Ask the owner.
- **A refusal when deactivating a branch**: it is the last active branch, or it still has open shifts. See "Deactivating a branch".
- **A staff member of the branch can't sign in after deactivation**: this is expected. Move them to an active branch in **Staff** if they will work there, or reactivate the branch.
- **A deactivated branch's device sales are missing from the reports**: the device hadn't sent them before the deactivation. They stay saved on it and are sent after reactivation. Don't clear the browser data on that device.
- **The branch is missing when registering a device, a staff member or an expense**: the branch is deactivated. Reactivate it first.
- **The receipt still prints the old details**: the device hasn't been online since the change. Get it online and wait a minute.
