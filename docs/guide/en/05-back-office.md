# Back office: setting up the restaurant

This chapter is for the owner and admins. It covers the first sign-in, the business settings, the menu, tables, staff, devices and recording expenses.

## First sign-in with a temporary password

This section is for the owner when a new restaurant account is opened, or after the Diyaf team resets their password.

The Diyaf team creates your restaurant's account, then sends you (by phone or WhatsApp) your email and a **temporary password** made of three groups of letters and digits, such as `k7mp-x3qa-9rtw`. The Diyaf team sees it only once, when it is issued, and doesn't keep it.

Why temporary? Because it travelled by phone or message, someone else may have seen it. So at the first sign-in Diyaf asks you to replace it with a password nobody knows but you.

1. Open the **Admin sign in** page.
2. Enter your **Email**, and in **Password** type the temporary password exactly as you received it, with the dashes.
3. Tap **Sign in**.
4. The **Change your password** page opens, saying "You signed in with a temporary password. Choose a new password to continue." Enter the temporary password again in **Temporary password**.
5. Enter your own password in **New password** (at least 8 characters, and different from the temporary one), then again in **Confirm the new password**.
6. Tap **Change password**.

What you will see: you move on to the back office. From now on you sign in with your new password. If you had signed in on another device or browser, you will need to sign in there again.

- No other back office page, and not **Set up this device** either, opens before you change the password. Any page you open brings you back to **Change your password**.
- If you want to leave without changing it now, tap **Sign out** under the form. You will be asked again at your next sign-in.
- The temporary password is valid for **72 hours**. If it expires before you change it, signing in shows "Your temporary password has expired. Ask for a new one."; ask the Diyaf team for a new one.

<!-- SCREENSHOT: /change-password, owner first sign-in, en -->

### First steps for a new account

A new account comes with: the business details you gave the Diyaf team (name, VAT number and CR), the first branch with the code `B01`, the chart of accounts, and one kitchen station called "Kitchen". There is no menu, no tables, no staff, no devices and no opening balances. Set the restaurant up in this order:

1. **Settings**: check the name, VAT number and CR, and add the logo and the receipt footer.
2. **Branches**: check the first branch's address and phone, as they print on the receipt.
3. **Stations**, then **Modifiers**, then **Menu**.
4. **Tables**.
5. **Staff**: add the cashiers, kitchen staff and managers with their PINs.
6. **Opening balances**: the cash in the safe and the bank balance on your first day, before the first sale. See [chapter 7](07-accounting.md).
7. Register the tablets (see [chapter 1](01-introduction.md)), then open the first shift.

## Signing in and finding your way

Sign in with email and password (see [chapter 1](01-introduction.md)). The side menu has:

| Menu | Use |
|---|---|
| Dashboard | Today's figures (see [chapter 6](06-reports-dashboard.md)) |
| Menu | Categories and items |
| Modifiers | Option groups such as portion and extras |
| Stations | Preparation areas |
| Tables | Areas and their tables |
| Staff | Staff, roles and PINs |
| Devices | Registered POS terminals and kitchen displays |
| Branches | Each branch's details: name, address, phone and CR (see [chapter 11](11-branches.md)) |
| Settings | Business and receipt details |
| Reports | Sales, VAT and accounting reports |
| Expenses | Recording purchases and bills |
| Opening balances | What each branch owns on its first day: cash, bank and others (see [chapter 7](07-accounting.md)) |

A manager who signs in with a password sees only **Dashboard**, **Reports** and **Expenses**.

**If your restaurant has more than one branch**: the owner chooses the branch at the top of the screen, or **All branches**, and the pages follow that choice. A branch manager sees their branch only: **Settings**, **Modifiers** and **Stations** are not shown to them, and they see the **Menu** without being able to edit it. Details in [chapter 11](11-branches.md).

> The back office works on a phone, a tablet and a computer. From your phone you can check sales and reports, add an expense or edit a menu item. On a phone the menu is a row of buttons at the bottom of the screen, with the other pages under **More**.

<!-- SCREENSHOT: /admin, dashboard with expanded sidebar, en -->

## Settings

**Business settings** is for the owner. It holds the **Business details**, which are the same for every branch:

- Name in Arabic and English, as printed on the receipt.
- **VAT number**: 15 digits, starts and ends with 3. No invoice can be issued without it.
- **Commercial registration (CR)**: 10 digits. It prints on the receipts of any branch that has no CR of its own.
- **Business logo**.
- **Receipt footer (Arabic)** and **Receipt footer (English)**, e.g. "Thank you for your visit".
- **Discount needing manager approval (%)**: any discount above this needs the manager PIN. 10% by default.

Tap **Save**. You see **Settings saved**.

The **Branch address** (branch name, street, district, city, building number, postal code, additional number and phone) has moved to the **Branches** page. The CR and VAT number stay here in Settings. The Settings page links to it. See [chapter 11](11-branches.md).

<!-- SCREENSHOT: /admin/settings, business details section, en -->

## Menu

The **Menu** page has two tabs: **Categories** and **Items**.

### Categories

Tap **New category** and enter the Arabic and English names, colour, image and **Sort order** (lower numbers come first). A category that still has items can't be deleted.

### Items

Tap **New item** and enter:

- The Arabic and English names and descriptions.
- The **Category**.
- The **Price**: it **Includes 15% VAT**. Enter what the guest pays, e.g. 35.00 SAR; don't add VAT on top. Why? See [chapter 7](07-accounting.md).
- The **Kitchen station**: where the item is prepared.
- The **Item image**: JPEG, PNG or WebP, up to 2 MB.
- The **Modifier groups** linked to the item.
- **Active**: turn it off to hide the item from the POS without deleting it (e.g. sold out today).

Changing a price does not change past orders: each order keeps the price it was sold at.

### One menu for every branch

The menu and its prices are the same in every branch, and only the owner edits them. To hide an item or category in one branch, choose the branch at the top of the screen, then turn off **Available in** that branch next to the item or category. **Active**, on the other hand, hides the item in every branch. Details in [chapter 11](11-branches.md).

<!-- SCREENSHOT: /admin/menu, item edit dialog for Chicken Kabsa, en -->

## Modifiers

A modifier group is a set of options shown when the item is chosen. Tap **New group**:

- **Selection type**: **Single choice** (like size: exactly one option) or **Multiple choice** (like extras).
- **Minimum**: 0 = optional, 1 = required.
- **Maximum**.

Then **Add option** for each option, with its **Price difference** (leave it at zero for **Free**); you can make one option the **Default**.

Example from the demo menu: "Portion", single choice, required: Quarter (default), Half (+18.00 SAR), Whole (+42.00 SAR). Price differences also include VAT.

## Kitchen stations

The **Kitchen stations** page lists the preparation areas, such as Grill, Cold & Salads and Drinks Bar. Tap **New station**. Link each item to its station so it shows on the right kitchen display.

## Tables and areas

Each branch has its own tables. If your restaurant has more than one branch, choose the branch at the top of the screen first. If the choice is **All branches**, the page asks you to **Choose a branch**.

1. Tap **New area**, e.g. "Main Hall" or "Family Section".
2. Inside the area tap **New table**, and enter the **Table name** (like T5, unique within the branch) and the **Capacity (seats)** from 1 to 100.

## Staff and PINs

Tap **New staff member** and choose the **Role**:

| Role | What it needs |
|---|---|
| Owner / Admin | Email and password (at least 8 characters) |
| Manager | A PIN; email and password are optional, for the back office |
| Cashier | A PIN |
| Kitchen | A PIN |

A PIN is 4 to 6 digits. To change it enter a **New PIN**, or tap **Remove PIN**. To stop someone without deleting them, turn off **Active**.

**Branch**: if your restaurant has more than one branch, the owner chooses the staff member's branch, or **All branches**. A cashier tied to a branch shows only on that branch's devices. The owner always covers all branches. See [chapter 11](11-branches.md).

Safety rules: you can't change your own role or deactivate yourself, and the last active owner can't be deactivated.

**Forgotten passwords**: Diyaf has no "Forgot password" link. If an admin or a manager forgets their password, the owner enters a new one for them in **Staff**. If the owner forgets theirs, they contact the Diyaf team, who send a new temporary password; the owner changes it at the first sign-in, as in "First sign-in with a temporary password" above.

> A PIN change reaches a device that is offline only once its connection returns.

<!-- SCREENSHOT: /admin/staff, new staff dialog with role cashier, en -->

## Devices

The **Devices** page lists every device: **Device code**, **Type**, **Last seen** and **Status** (**Active** or **Revoked**). With **All branches** chosen at the top of the screen, a **Branch** column shows too.

- **Registering a new device**: on the device itself, through **Device settings**, choosing the **Branch** if your restaurant has more than one. See [chapter 1](01-introduction.md) and [chapter 11](11-branches.md).
- **Revoke device**: when a device is lost or replaced. It can't be undone. If a warning says there are unsynced operations, sales that have not arrived yet may be lost, so first try to get the device online.
- **Reset this device**: from **Device settings** on the device itself, with the admin password. It is blocked while there is unsynced data or an open shift. The device then gets a new code.

### The "Demo history" devices

In the demo data two devices show the **Demo history** badge and the **Revoked** status: `H01` in Riyadh Branch, the source of the past three weeks of sales, and `H02` in Jeddah Branch, the source of the past two weeks of sales. These are the sales you see on the dashboard and in reports. They are not real devices and can't be revoked or reactivated; leave them as they are.

<!-- SCREENSHOT: /admin/devices, list with P01 active and H01 demo history, en -->

## Expenses

Record purchases and bills here (rent, salaries, electricity, food supplies...). The system posts the accounting entry for you.

If your restaurant has more than one branch, every expense is recorded for one branch. The owner sees a **Branch** field on the form; the suggested branch is the one chosen at the top of the screen. A branch manager records for their own branch directly. See [chapter 11](11-branches.md).

1. Tap **New expense**.
2. Choose the **Category**, e.g. "Food and ingredient purchases" or "Rent".
3. Choose the **Date** (it can't be in the future).
4. Type the **Description**.
5. Enter the **Total**: the amount on the receipt, as paid.
6. Turn on **Includes 15% VAT** if the receipt is a tax invoice from a VAT-registered supplier. A preview of **Net** and **VAT** appears.
7. Choose **Paid from**: **Cash** or **Bank**.
8. Optional: **Supplier name**, **Supplier VAT number**, **Receipt or invoice number**.
9. Tap **Save**. You see **Expense recorded**.

Example: a food supplier's invoice of 3,450.00 SAR including VAT, paid in cash. Net 3,000.00 SAR and VAT 450.00 SAR.

**Editing**: expenses can't be edited. Delete it and enter it again. Deleting posts a reversing entry, so the reports stay correct. Deleting can't be undone.

<!-- SCREENSHOT: /admin/expenses, new expense dialog with VAT preview, en -->

## Tips

- Change the temporary password on the day you receive it, and don't keep it in the WhatsApp chat afterwards.
- Choose a password you don't use on any other site.
- Fill in the **VAT number** and **Commercial registration (CR)** before the first sale.
- Enter each branch's **Opening balances** before its first sale.
- Always enter prices including VAT.
- Link every item to a station, otherwise it shows on every kitchen display under **General**.
- Use **Active** instead of deleting for temporary items and staff who have left.
- Record expenses as they happen, so profit and loss and the VAT return stay accurate.
- If your restaurant has more than one branch, check the branch name at the top of the screen before adding a table, staff member, device or expense.

## If something goes wrong

- **Incorrect credentials when signing in with the temporary password**: type it exactly as you received it, in lower-case letters with the dashes, and with no space at the start or end.
- **"Your temporary password has expired. Ask for a new one."**: 72 hours have passed. Ask the Diyaf team for a new one.
- **"The current password is not correct"** on the change password page: type the temporary password again exactly as you received it.
- **"The two passwords do not match"**: type the same new password in both fields.
- **"The new password must be different from the current one"**: don't keep the temporary password as your own. Choose another one of at least 8 characters.
- **"This account is suspended. Contact Diyaf support."** or **"Your branch is deactivated. Ask the account owner to reactivate it."** when signing in: see [chapter 10](10-faq-troubleshooting.md).
- **Cannot delete: still used by...**: the category has items, or the station is linked to items or devices. Move them first.
- **Someone changed this record. Reload and try again.**: someone else edited the same record. Tap **Reload** and make your change again.
- **The image is larger than 2 MB**: use a smaller image.
- **Choose an expense category** or **The date cannot be in the future**: correct the field.
- **This is outside your branch**: you are tied to a branch and tried to open another branch's data. See [chapter 11](11-branches.md).
