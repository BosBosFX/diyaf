# Shifts and the cash drawer

This chapter is for cashiers and managers. It covers opening a shift, cash movements, the X and Z reports, and closing the shift with a count.

## Why shifts?

A shift is the time between opening and closing the drawer on one device. It tells you how much should be in the drawer, so you can compare it with what is actually there.

- A shift belongs to a **device**, not to a person. Cashiers can swap with their PINs and the shift carries on.
- All of a shift's sales count on the shift's **business date**, the day it was opened, even after midnight. Example: a shift opened at 11:00 AM on Thursday and closed at 1:30 AM on Friday puts all its sales in Thursday's reports.

## Opening the shift

1. After signing in you see **Open shift** if no shift is open.
2. Count the cash in the drawer and enter it as the **Opening float**, e.g. 500.00 SAR.
3. Tap **Open shift**.

This also works offline.

<!-- SCREENSHOT: /pos/shift/open, opening float 500.00 entered, en -->

## The Shift screen

Open **Shift** to see **Opened**, **Opened by**, **Opening float** and **Cash movements**.

The screen does not show the expected amount in the drawer: "The expected drawer total is hidden until you count the cash at close." This is deliberate, so the count at close is honest.

<!-- SCREENSHOT: /pos/shift, shift panel with two cash movements, en -->

## Cash in and cash out

Use these when cash goes into or out of the drawer for something other than a sale.

### Cash in

Example: the manager brings 200.00 SAR of change from the main cash box.

1. Tap **Cash in**.
2. Enter the **Amount** and the **Reason**.
3. Tap **Record**.

### Cash out

Example: 50.00 SAR is taken from the drawer to buy ice, or some cash is moved to the main cash box.

1. Tap **Cash out**.
2. Enter the **Amount** and the **Reason**.
3. The manager approves with their PIN (**Manager approval for cash out**).

You can't take out more than the expected cash in the drawer.

> In the books, a cash out moves money from the drawer to the main cash box. If the money is spent on a purchase, the owner records the expense on the **Expenses** page with **Paid from: Cash**. This takes the money back out of the main cash box, so it is not counted twice. See [chapter 7](07-accounting.md).

## The X report (shift so far)

The X report shows the open shift's figures without closing it: sales, refunds, payment methods and the expected cash.

1. In **Shift** tap **X report**.
2. Because it reveals the expected cash, a signed-in cashier needs manager approval (**Request approval**). A signed-in manager does not.
3. Tap **Print** or **Back**.

The X report changes nothing and can be printed many times. It carries the line "Internal report, not a tax document".

## Closing the shift with a blind count

### Before closing

Finish or cancel every order that is open, on hold or awaiting payment. If any remain you see **Open orders block the close** and a **View orders** button.

### Steps

1. In **Shift** tap **Close shift**.
2. Count the cash in the drawer without looking at any expected figure. Enter the total as **Counted cash**.
3. Tap **Show result**. **Expected cash** and **Variance** appear.
4. If the result is **The count matches**, tap **Close shift**.
5. If there is a variance (**Over** or **Short**), closing needs the manager PIN (**Manager approval to close with a variance**).

<!-- SCREENSHOT: /pos/shift/close, result revealed with a short variance of 5.00, en -->

### How expected cash is worked out

Expected cash = opening float + cash sales − cash refunds + cash in − cash out.

Card payments don't count, because they are not in the drawer. The change you gave back doesn't count either: only the order's cash value counts.

Example:

| Item | Amount |
|---|---|
| Opening float | 500.00 SAR |
| Cash sales | 1,240.00 SAR |
| Cash refunds | −63.00 SAR |
| Cash in (change) | 200.00 SAR |
| Cash out (ice) | −50.00 SAR |
| **Expected cash** | **1,827.00 SAR** |
| Counted cash | 1,822.00 SAR |
| **Variance** | **Short 5.00 SAR** |

### Recount

After **Show result** you can tap **Recount**, but it needs the manager PIN (**Manager approval to recount**). Why: if anyone could recount freely, the figure could be changed until it matched, and nobody would know. The device remembers the first count even if you leave the screen.

## The Z report (shift close)

After the close the **Z report** prints automatically. It contains:

- **Sales**: invoice count, gross, discounts, net (excl. VAT) and VAT.
- **Refunds** and **Net sales**.
- **Orders**: paid and cancelled, **Average ticket**, and **By order type**.
- **Payments** per method.
- **Cash drawer**: float, cash sales and refunds, cash in and out, **Expected**, **Counted**, **Variance**, and who **Approved by** the variance.
- **Documents**: the first and last invoice numbers.
- **By cashier**.

Screen buttons: **Print** and **Open new shift**.

The Z report is stored as it was; reprinting prints that same stored copy. You can print the most recent one from **Last Z report**.

<!-- SCREENSHOT: /pos/shift/report/:shiftId?kind=z, Z report preview, en -->

## What happens in the books?

Opening the shift, cash in and out, the variance and the close are all recorded automatically. A shortage shows as an expense in "Cash over and short"; an overage reduces it. Full examples in [chapter 7](07-accounting.md).

## Tips

- Count the float before opening the shift, and count the drawer calmly before closing.
- Give a clear reason for every cash in and cash out: it shows on the Z report and in the journal.
- Close the shift at the end of every business day so the reports stay clear.
- Don't count until every order is finished.

## If something goes wrong

- **Finish or cancel the open orders first**: tap **View orders** and finish them.
- **The drawer figures changed. Count again.**: something happened during the close (e.g. a payment arrived). Count again.
- **This is more than the cash in the drawer**: the cash out is more than expected. Check the amount.
- **The device can't be reset because a shift is open**: close the shift with a Z report first.
