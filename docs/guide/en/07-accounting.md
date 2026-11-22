# Accounting in plain words

This chapter is for the owner and anyone who checks the numbers. You don't need an accounting background. It explains why the numbers look the way they do, what Diyaf records for each event, and how those entries reach the trial balance, profit and loss and the VAT return.

## Why Diyaf writes the entries itself

Every sale, refund, cash movement and expense produces an **accounting entry** that the system records automatically. Nobody types entries by hand and there is no screen to change them. That keeps the books balanced at all times, and the reports match what really happened.

Even for **opening balances** you don't write an entry: you enter the amounts only, and Diyaf builds the balanced entry itself. See "Opening balances" below.

## Prices include VAT

Menu prices in Diyaf **include 15% VAT**. The price the guest sees is what they pay, and the VAT is part of it.

To take the VAT out of a VAT-inclusive price: VAT = price × 15 ÷ 115, and net = price − VAT.

| Price incl. VAT | Net (the restaurant's) | VAT (the state's) |
|---|---|---|
| 23.00 SAR | 20.00 SAR | 3.00 SAR |
| 35.00 SAR (Chicken Kabsa) | 30.43 SAR | 4.57 SAR |
| 22.00 SAR (Cheese Kunafa) | 19.13 SAR | 2.87 SAR |
| 6.00 SAR (Laban) | 5.22 SAR | 0.78 SAR |

VAT is worked out for each line separately, rounded to the nearest halala, then added up. So the order's VAT can differ by a halala or two from VAT worked out on the order total. That is normal.

> The VAT you collect from guests is not the restaurant's income. You hold it for a while, then pay it to the state. That is why it shows in the books as something you owe, not as revenue.

## Debit and credit in two lines

Every entry has two equal sides:

- **Debit**: the account where what you **own** (cash, money due to you) **goes up**, or where your **expenses** go up.
- **Credit**: the account where what you **owe** (VAT payable) or your **revenue** goes up, or where what you own goes down.

Total debits = total credits in every entry. That is what keeps the trial balance **Balanced**.

## The chart of accounts

These are the accounts Diyaf uses, with their names as they appear in reports:

| Code | Account | Type | What it represents |
|---|---|---|---|
| 1101 | POS cash drawers | Asset | Cash in the cashier drawers during a shift |
| 1102 | Main cash box | Asset | Cash outside the drawers (the restaurant's safe) |
| 1103 | Card settlements receivable (mada/cards) | Asset | Card sales the bank has not paid in yet |
| 1104 | Bank | Asset | The restaurant's bank account |
| 1105 | VAT input (recoverable) | Asset | VAT you paid on purchases and get back |
| 1106 | Other receivables | Asset | Amounts owed to you from before Diyaf, e.g. a VAT refund due from ZATCA (opening balances only) |
| 2101 | VAT output (payable) | Liability | VAT you collected from guests and owe the state |
| 2105 | Other payables | Liability | Amounts you owed from before Diyaf, e.g. VAT still to pay to ZATCA (opening balances only) |
| 3101 | Capital and opening balances | Equity | What the owner started with |
| 3102 | Retained earnings | Equity | Past profits kept in the restaurant (used in opening balances) |
| 4101 | Sales revenue | Revenue | Sales without VAT, before discounts |
| 4102 | Sales discounts | Revenue (deducted) | Discounts given, without VAT |
| 4103 | Sales returns | Revenue (deducted) | Refunded sales, without VAT |
| 5101 | Food and ingredient purchases | Cost of sales | |
| 5102 | Packaging and disposables | Cost of sales | |
| 5201 to 5210, and 5299 | Salaries and wages, Rent, Electricity and water, Telecom and internet, Maintenance and repairs, Cleaning and supplies, Marketing and advertising, Delivery app commissions, Bank and card fees, Government fees, Other expenses | Operating expenses | The expense categories |
| 5901 | Cash over and short | Other items | Drawer differences at close |

## What gets recorded for each event

The examples use an order for table T3: Chicken Kabsa 35.00 + Cheese Kunafa 22.00 + Laban 6.00 = **63.00 SAR**, of which 54.78 SAR is net and 8.22 SAR is VAT.

### Cash sale

The guest paid 100.00 SAR in cash and took 37.00 SAR change.

| Account | Debit | Credit |
|---|---|---|
| 1101 POS cash drawers | 63.00 | |
| 4101 Sales revenue | | 54.78 |
| 2101 VAT output (payable) | | 8.22 |
| **Total** | **63.00** | **63.00** |

Why 63.00 and not 100.00? The change left the drawer at the same moment, so it isn't recorded.

### Card sale

| Account | Debit | Credit |
|---|---|---|
| 1103 Card settlements receivable (mada/cards) | 63.00 | |
| 4101 Sales revenue | | 54.78 |
| 2101 VAT output (payable) | | 8.22 |

Card money doesn't go straight to the bank, because the bank pays it in later, minus its fee. So it waits in "Card settlements receivable".

### Split payment

Card 40.00 SAR, and cash received 50.00 SAR (change 27.00 SAR).

| Account | Debit | Credit |
|---|---|---|
| 1101 POS cash drawers | 23.00 | |
| 1103 Card settlements receivable (mada/cards) | 40.00 | |
| 4101 Sales revenue | | 54.78 |
| 2101 VAT output (payable) | | 8.22 |

### Sale with a discount

A 10% order discount for "VIP guest". The discount is 6.30 SAR, so the guest pays 56.70 SAR in cash. After the discount the net is 49.31 SAR and the VAT 7.39 SAR.

| Account | Debit | Credit |
|---|---|---|
| 1101 POS cash drawers | 56.70 | |
| 4102 Sales discounts | 5.47 | |
| 4101 Sales revenue | | 54.78 |
| 2101 VAT output (payable) | | 7.39 |
| **Total** | **62.17** | **62.17** |

Why a separate discount line? So the reports show how much you sold at full price (54.78) and how much you gave away in discounts (5.47). The discount without VAT is 5.47 SAR; the other 0.83 SAR of the 6.30 is VAT that is no longer due (8.22 − 7.39 = 0.83).

### Refund (credit note)

A full refund of the first cash sale (63.00 SAR):

| Account | Debit | Credit |
|---|---|---|
| 4103 Sales returns | 54.78 | |
| 2101 VAT output (payable) | 8.22 | |
| 1101 POS cash drawers | | 63.00 |

A refund lowers the VAT you owe, and lowers revenue through "Sales returns". If the sale had been paid by card, the credit would go to "Card settlements receivable". The refund counts on the business day of the shift in which it was made.

### Opening the shift

An opening float of 500.00 SAR moves from the main cash box to the drawer:

| Account | Debit | Credit |
|---|---|---|
| 1101 POS cash drawers | 500.00 | |
| 1102 Main cash box | | 500.00 |

### Cash in and cash out

Cash in of 200.00 SAR in change:

| Account | Debit | Credit |
|---|---|---|
| 1101 POS cash drawers | 200.00 | |
| 1102 Main cash box | | 200.00 |

Cash out of 50.00 SAR:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 50.00 | |
| 1101 POS cash drawers | | 50.00 |

A cash out is not an expense. It moves cash from the drawer to the main cash box. If the money was really spent on a purchase, record it under **Expenses** with **Paid from: Cash**. For the 50.00 SAR of ice:

| Account | Debit | Credit |
|---|---|---|
| 5101 Food and ingredient purchases | 43.48 | |
| 1105 VAT input (recoverable) | 6.52 | |
| 1102 Main cash box | | 50.00 |

The cash out put 50.00 into the main cash box and the expense takes it out again, so the main cash box is unchanged and the cost is recorded once. If the shop gave no tax invoice, turn off "Includes 15% VAT": the whole 50.00 is then the cost.

### Drawer variance at close

In the [chapter 4](04-shifts-cash-drawer.md) example, expected cash was 1,827.00 SAR and the count was 1,822.00 SAR: **Short** 5.00 SAR.

| Account | Debit | Credit |
|---|---|---|
| 5901 Cash over and short | 5.00 | |
| 1101 POS cash drawers | | 5.00 |

Had the count been 1,830.00 SAR (**Over** 3.00 SAR), the entry would be reversed:

| Account | Debit | Credit |
|---|---|---|
| 1101 POS cash drawers | 3.00 | |
| 5901 Cash over and short | | 3.00 |

### Closing the shift

The counted cash goes back from the drawer to the main cash box:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 1,822.00 | |
| 1101 POS cash drawers | | 1,822.00 |

After the close, "POS cash drawers" is back to zero for this shift: 500 + 1,240 − 63 + 200 − 50 − 5 − 1,822 = 0. Every riyal that entered the drawer is accounted for.

### Expense with input VAT

A food supplier's invoice of 3,450.00 SAR including VAT, paid from the main cash box:

| Account | Debit | Credit |
|---|---|---|
| 5101 Food and ingredient purchases | 3,000.00 | |
| 1105 VAT input (recoverable) | 450.00 | |
| 1102 Main cash box | | 3,450.00 |

The input VAT (450.00) is not a cost to you, because you deduct it from the VAT you owe in the return. So the food cost in profit and loss is only 3,000.00.

### Expense without VAT

Salaries of 12,000.00 SAR paid from the bank (no VAT on salaries):

| Account | Debit | Credit |
|---|---|---|
| 5201 Salaries and wages | 12,000.00 | |
| 1104 Bank | | 12,000.00 |

### Deleting an expense

The original entry is not wiped. The system posts a reversing entry with the source **Reversal**: the same lines with debit and credit swapped, on the original entry's date. The expense's effect becomes zero and the record stays clear for anyone checking.

### Opening balances

Every restaurant starts with some money in the cash box and the bank. In the demo data, Riyadh Branch has this opening entry:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 10,000.00 | |
| 1104 Bank | 50,000.00 | |
| 3101 Capital and opening balances | | 60,000.00 |

Jeddah Branch has its own opening entry (cash box 5,000.00, bank 30,000.00, capital 35,000.00). Each branch keeps its own books; see "The books per branch" in [chapter 11](11-branches.md).

How to enter your restaurant's balances, why they post against capital, and how to correct them: see the "Opening balances" section below.

### Events that post nothing

- Taking the order, sending to the kitchen, holding, and kitchen status changes: no entry, because no money has changed hands yet.
- Cancelling an order before payment: no entry and no invoice.
- Change given back: not recorded; only the amount applied to the order is.

## Opening balances

This section is for the owner and the branch manager.

### What they are, and why you need them

The day you start selling on Diyaf is not your restaurant's first day. There is cash in the safe and money in the bank. Diyaf doesn't know these amounts until you enter them. If you don't:

- "Main cash box" goes negative after the first expense you pay from it. For example, after a 3,450.00 SAR food invoice paid from the cash box its balance becomes minus 3,450.00 SAR, as if you had spent money you never had.
- "Bank" doesn't match your bank statement.

**Opening balances** are what the branch owns, and what it owes, on its first day. You enter them once for each branch.

### Why they post against capital

Every entry has two equal sides. The money in the cash box and the bank on day one came from somewhere: from the owner, or from past profits. That other side is the account **3101 Capital and opening balances**.

You enter what the branch owns (and what it owes, if anything), and Diyaf works out the capital line itself:

**Capital = what the branch owns − what it owes**

Example: a new restaurant starts selling on Diyaf. Its safe holds 8,000.00 SAR and its bank account 45,000.00 SAR:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 8,000.00 | |
| 1104 Bank | 45,000.00 | |
| 3101 Capital and opening balances | | 53,000.00 |
| **Total** | **53,000.00** | **53,000.00** |

You entered two lines only; Diyaf added the capital line (53,000.00) so the entry balances.

If your accountant tells you that part of this money is past profits that were never taken out, e.g. 13,000.00 SAR, add a **3102 Retained earnings** line on the credit side, and the capital gets smaller:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 8,000.00 | |
| 1104 Bank | 45,000.00 | |
| 3102 Retained earnings | | 13,000.00 |
| 3101 Capital and opening balances | | 40,000.00 |
| **Total** | **53,000.00** | **53,000.00** |

### VAT from before your opening date

If on your opening date you still owe ZATCA VAT for an earlier period, enter that amount under **2105 Other payables** (credit). If ZATCA still owes you a VAT refund, enter it under **1106 Other receivables** (debit).

Example: a restaurant opens on Diyaf on 1 November. Its safe holds 8,000.00 SAR, its bank account 45,000.00 SAR, and it still owes 4,200.00 SAR of VAT for October:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 8,000.00 | |
| 1104 Bank | 45,000.00 | |
| 2105 Other payables | | 4,200.00 |
| 3101 Capital and opening balances | | 48,800.00 |
| **Total** | **53,000.00** | **53,000.00** |

The capital is 4,200.00 lower than in the first example, because that money in the bank is owed to ZATCA. Your **VAT return** in Diyaf doesn't change: it covers only the invoices and expenses recorded in Diyaf.

A refund works the other way round. With 1,800.00 SAR due back from ZATCA, add **1106 Other receivables** 1,800.00 on the debit side. The debits are then 54,800.00, and the capital is 54,800.00.

This version has no screen to record paying that VAT to ZATCA or receiving the refund. The balance therefore stays on 2105 or 1106, and the bank in Diyaf doesn't show the payment. Ask your accountant how to treat it.

### Where they show

- **Trial balance**: the balances appear in the **Opening** column for periods that start after their date. The trial balance stays **Balanced**.
- **General journal**: the entry shows with the source **Opening balance**.
- **Profit and loss**: not affected. Opening balances are neither a sale nor an expense.
- **VAT return**: not affected. The return is built from invoices and expenses only.

### The accounts in the list

The page offers the accounts that can have an opening balance, that is what you own, what you owe, and equity:

| Account | Suggested side |
|---|---|
| 1102 Main cash box | Debit |
| 1103 Card settlements receivable (mada/cards) | Debit |
| 1104 Bank | Debit |
| 1106 Other receivables | Debit |
| 2105 Other payables | Credit |
| 3102 Retained earnings | Credit |

Revenue and expense accounts are not offered, because opening balances are not sales or expenses. Four more accounts are not offered either:

- **1101 POS cash drawers**: the cash in a drawer is the shift's float, moved from the main cash box when the shift opens. So enter all the cash in the restaurant under "Main cash box".
- **3101 Capital and opening balances**: Diyaf works it out itself.
- **1105 VAT input** and **2101 VAT output**: Diyaf fills them only from the invoices and expenses you record in it, and the VAT return is built from those same documents. VAT from before your opening date goes under "Other payables" or "Other receivables" (see "VAT from before your opening date" above).

### Entering the balances before the first sale

Who can: the owner for any branch, and the branch manager for their branch. A manager who signs in with a password doesn't see this page.

1. Open **Opening balances** in the side menu (after **Expenses**; on a phone, under **More**). The owner can also tap **Opening balances** next to any active branch on the **Branches** page, which opens the page on that branch.
2. If the choice at the top of the screen is **All branches**, choose a branch. Balances are entered for each branch on its own.
3. **Opening date**: the date of the opening balances. The suggestion is the first day of the month. It can't be after today, or after the branch's first activity (its first shift, sale or expense). Why? So that no report shows money spent before it existed.
4. Under **Accounts**: choose the **Account** and enter the **Amount**. Diyaf picks the side (**Debit** or **Credit**) from the account type, and you rarely need to change it. For example: an overdrawn bank account (a negative balance) goes on the **Credit** side. For another account tap **Add an account**; to remove a line tap **Delete** next to it.
5. Look at the **What will be posted** card: **Total debit**, **Total credit**, the **Capital** line Diyaf will add, and the **Entry total**.
6. Optional: type a **Note (optional)**, e.g. "As per the bank statement on 1 November".
7. Tap **Save opening balances**.

What you will see: **Opening balances saved** appears, and the form stays open with the saved balances. As long as the branch has not issued any receipt yet, you can change them whenever you like: change what you need, then tap **Save changes**. To remove them all, set every amount to zero; "All amounts are zero: saving will remove the current opening balances." appears; then save.

<!-- SCREENSHOT: /admin/opening-balances, owner, a new branch with no sales, form with Main cash box 8,000.00 and Bank 45,000.00, preview showing Capital 53,000.00, en -->

### Correcting the balances after the first sale

After the branch's first receipt (or credit note) the opening balances are locked and can't be changed silently. Why? Because every report since that day depends on them, and changing them without a trace would rewrite the past without anyone knowing. So any change becomes a **correction** with a written reason, and the record keeps both the old and the new balances.

1. Open **Opening balances** and choose the branch. The **Current opening balances** card shows, read-only, with the **Branch has sales** badge.
2. Tap **Correct opening balances**. A message above the form reminds you that saving here is a correction that reverses the current entry and posts a new one.
3. Change the amounts. The **Opening date** stays the date of the original balances and can't change; under it you see "The date is fixed after the first sale". (If the branch started selling before any balances were entered, the page shows **No opening balances**; you add them with the same button, and you choose the date, on or before the branch's first activity.)
4. Type the **Reason for the correction** (at least 3 characters). This field is required.
5. Tap **Save the correction**. To back out without saving, tap **Cancel**.

Example from the demo: Riyadh Branch's opening bank balance is 50,000.00 SAR, then the owner finds the bank statement on that day said 48,500.00 SAR. They type the reason "Bank balance as per statement" and save. Diyaf posts two entries, both on the date of the original balances.

A reversing entry (source **Reversal**) that cancels the old one:

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | | 10,000.00 |
| 1104 Bank | | 50,000.00 |
| 3101 Capital and opening balances | 60,000.00 | |
| **Total** | **60,000.00** | **60,000.00** |

Then a new opening entry (source **Opening balance**):

| Account | Debit | Credit |
|---|---|---|
| 1102 Main cash box | 10,000.00 | |
| 1104 Bank | 48,500.00 | |
| 3101 Capital and opening balances | | 58,500.00 |
| **Total** | **58,500.00** | **58,500.00** |

The result: the bank is 1,500.00 lower, and the capital is 1,500.00 lower. **Profit and loss** and the **VAT return** don't change, because the correction doesn't touch sales or expenses. The **Trial balance** shows the corrected balances, even for earlier periods, and the **General journal** shows both entries. At the bottom of the opening balances page, the **Earlier entries (reversed)** card lists every opening entry that was cancelled, with its date, note and total. The reason for the correction shows with the current balances.

<!-- SCREENSHOT: /admin/opening-balances, owner, Riyadh Branch (locked), correction form with the reason field, en -->

### Common mistakes

- **Entering the drawer float on its own**: the list has no drawer account. Enter all the cash under "Main cash box"; when a shift opens, the float moves from it to the drawer.
- **Looking for an account that isn't in the list**: each account is used once, so an account chosen on one line doesn't show on the other lines. Add the two amounts into one line.
- **A date after the branch's first activity**: the system refuses it with "The opening date must be on or before the branch's first activity". Choose a date on or before your first day.
- **Entering every branch's balances in one branch**: each branch has its own balances. If the branches share one bank account, agree with your accountant how to split its balance between them.
- **Looking for the VAT accounts**: they are not in the list. VAT you still owe from before your opening date goes under **2105 Other payables**, and a refund due to you under **1106 Other receivables**. File that VAT with ZATCA as you did before.

### If something goes wrong

- **"This branch is inactive, so its opening balances can only be viewed."**: balances can't be saved for a deactivated branch. Reactivate it first in **Branches**.
- **"These opening balances were changed by someone else. The latest version is shown, review it and try again."**: someone saved the balances at the same time. Diyaf shows the latest version; check it and make your change again if needed.
- **"Write the reason for the correction (at least 3 characters)"**: the branch has already sold, so the change is a correction and needs a reason.
- **"Choose an account for every amount"**: a line has an amount but no account. Choose the account, or delete the line.

## The trial balance

The trial balance lists the balance of every account on a date. Because every entry balances, total debits must equal total credits, and you see **Balanced**.

A simple example: the opening entry, then a shift with a 500.00 float containing the 63.00 cash sale and the 63.00 card sale, closed with a count of 563.00 and no variance, then the 3,450.00 food invoice paid from the cash box:

| Account | Closing debit | Closing credit |
|---|---|---|
| 1101 POS cash drawers | 0.00 | |
| 1102 Main cash box | 6,613.00 | |
| 1103 Card settlements receivable (mada/cards) | 63.00 | |
| 1104 Bank | 50,000.00 | |
| 1105 VAT input (recoverable) | 450.00 | |
| 2101 VAT output (payable) | | 16.44 |
| 3101 Capital and opening balances | | 60,000.00 |
| 4101 Sales revenue | | 109.56 |
| 5101 Food and ingredient purchases | 3,000.00 | |
| **Total** | **60,126.00** | **60,126.00** |

Main cash box: 10,000 − 500 (float) + 563 (back from the drawer) − 3,450 (food) = 6,613.00.

On screen the report also shows the **Opening** column (the balance before the period starts) and the period's **Debit** and **Credit**. Tap any account to see its entries in the **General journal**.

**Opening** is one figure per account: a debit balance shows as a plain number, a credit balance in parentheses. For example, Capital and opening balances shows (60,000.00).

<!-- SCREENSHOT: /admin/reports/trial-balance, balanced banner visible, en -->

## Profit and loss

Profit and loss adds up only the revenue and expense accounts for the period. VAT, cash and bank don't appear in it.

Example for one month:

| Line | Amount |
|---|---|
| Sales revenue | 120,000.00 |
| Sales discounts | (2,000.00) |
| Sales returns | (1,000.00) |
| **Net revenue** | **117,000.00** |
| Food and ingredient purchases | 35,000.00 |
| Packaging and disposables | 2,000.00 |
| **Total cost of sales** | **37,000.00** |
| **Gross profit** | **80,000.00** |
| Salaries and wages | 30,000.00 |
| Rent | 15,000.00 |
| Electricity and water | 4,000.00 |
| Marketing and advertising | 1,000.00 |
| **Total operating expenses** | **50,000.00** |
| Cash over and short | 25.00 |
| **Total other expenses** | **25.00** |
| **Net profit** | **29,975.00** |

If expenses are more than revenue you see **Gross loss** or **Net loss**.

> In this version profit and loss does not include the cost of ingredients actually used (there is no inventory). Purchases count as a cost on the day they are recorded.

<!-- SCREENSHOT: /admin/reports/profit-loss, this month, en -->

## The VAT return

The idea is simple: **VAT due = output VAT − input VAT**.

- **Output VAT**: VAT on sales invoices, minus VAT on credit notes.
- **Input VAT**: VAT on expenses recorded as **Includes 15% VAT**.

Example for the same month:

| Line | VAT |
|---|---|
| Sales | 17,700.00 |
| Credit notes | (150.00) |
| **Net output VAT** | **17,550.00** |
| Purchases with VAT | 8,550.00 |
| Purchases without VAT (salaries) | 0.00 |
| **Net VAT due** | **9,000.00** |

How we got there: net sales after discounts 118,000.00 × 15% = 17,700.00. Returns 1,000.00 × 15% = 150.00. Purchases with VAT (food, packaging, rent, electricity, marketing) total 57,000.00 net × 15% = 8,550.00.

If input is more than output you see **Net VAT credit** with **In your favour**. In the trial balance example above: output 16.44, input 450.00, so 433.56 SAR is in your favour.

> Keep the supplier's tax invoice for every expense where you turned on "Includes 15% VAT". Ask your accountant about the conditions for recovering input VAT.

<!-- SCREENSHOT: /admin/reports/vat-return, this month, en -->

## What the accounting does not do in this version

- It does not record the bank paying in card sales, or the card fee, automatically, so "Card settlements receivable" keeps growing.
- There is no screen for manual entries. The **Opening balances** page accepts amounts only, and Diyaf builds the entry itself.
- It does not record paying VAT to ZATCA or getting VAT back.
- It does not file the VAT return with ZATCA.
- No inventory and no recipe costing.
- No year-end closing.

**Card money in the meantime**: you can't record the bank paying in card sales, so "Card settlements receivable" shows all card sales to date and "Bank" does not match your bank statement. To keep the profit right, record the card fees each month on the **Expenses** page under **Bank and card fees**, **Paid from: Bank**, with "Includes 15% VAT" on if the bank's tax invoice shows VAT. Then "Bank" plus "Card settlements receivable" together match the real money, even though the split between them does not. Ask your accountant to settle the split at the end of the period.

## Tips

- Enter each branch's **Opening balances** before its first sale, from the bank statement and the safe count on your first day.
- Check the trial balance every month and make sure it is **Balanced**.
- Record every supplier invoice with the right VAT: it lowers the VAT you owe.
- If "Cash over and short" keeps showing shortages, review the Z reports and who approved the variances.

## If something goes wrong

- **An expense was recorded wrongly**: delete it and enter it again. Deleting posts a reversing entry.
- **"Main cash box" or "Bank" is negative**: the branch's opening balances were not entered, or are incomplete. See "Opening balances".
- **Today's figures don't match the Z report**: make sure every device has sent its sales (**Pending** is zero).
- **Trial balance not balanced**: this must not happen. Tell support.
