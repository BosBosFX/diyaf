# Dashboard and reports

This chapter is for the owner and managers. It explains each report in plain words: what it shows and when to use it. Reports and the dashboard need an internet connection.

## Dashboard

The dashboard opens as soon as you enter the back office and refreshes itself every 30 seconds.

| Card | Meaning |
|---|---|
| Today's net sales | Sales of the current business day after discounts and minus refunds, including VAT, compared with **Yesterday** |
| Orders | The number of paid invoices today |
| Average ticket | Net sales ÷ number of invoices |
| Open shifts | How many devices have an open shift right now |
| Last 7 days | A chart of net sales per day |
| Top items today | The five best-selling items by quantity |

Tap **View all reports** to go to the reports.

<!-- SCREENSHOT: /admin, dashboard with 7-day trend and top items, en -->

## Opening a report and choosing the period

1. Open **Reports** and choose a report.
2. Choose the **Period**: **Today**, **Yesterday**, **Last 7 days**, **This month**, **Last month** or **Custom dates** (from... to...).
3. The default period is from the first of the month to today; the longest is 366 days.

### The business day

Every report uses the **business day**, the date the shift was opened. A sale after midnight in a shift opened yesterday counts for yesterday. A refund counts on the business day of the shift in which it was made, not on the day of the original sale.

## Sales reports

### Sales summary

One row per day: **Invoices**, **Gross**, **Discounts**, **Sales**, **Refund count** and **Refunds**, **Net sales**, **VAT**, **Net excl. VAT** and **Average ticket**.

Use it to see how each day went and to compare days.

### Sales by item

For each item: **Sold**, **Refunded**, **Net qty**, **Total** and **Share** of all sales.

Use it to see what sells well and what doesn't.

### Sales by category

Like the previous report, but per menu category, such as "Grills" or "Beverages".

### Payment methods

Takings by **Cash** and **Card**, refunds per method, and the net.

Use it to match what the bank paid in for card sales against Diyaf's card sales.

## The VAT report

### VAT return

It has three sections:

- **Output VAT (sales)**: VAT on sales minus VAT on credit notes.
- **Input VAT (purchases)**: VAT on expenses recorded as **Includes 15% VAT**; it also counts purchases without VAT.
- **VAT due**: output minus input. If input is larger you see **Net VAT credit** and **In your favour**.

This is a summary to help you or your accountant fill in the return on ZATCA's portal. Diyaf does not file the return. Full example in [chapter 7](07-accounting.md).

## Accounting reports

These are for the owner and admins only; managers don't see them.

- **General journal**: every entry the system posted, with **Debit** and **Credit** lines. Filter by **Source** (Sale, Refund, Expense...) or **Account**.
- **Trial balance**: for each account: **Opening**, the period's **Debit** and **Credit**, and **Closing debit** or **Closing credit**. It must show **Balanced**. Tap any account to see its entries in the journal.
- **Profit and loss**: revenue, cost of sales, **Gross profit**, operating expenses, other expenses and **Net profit** (or **Net loss**).

Full explanation with examples in [chapter 7](07-accounting.md).

<!-- SCREENSHOT: /admin/reports, report list as owner, en -->

## Printing and exporting

- **Print A4**: prints the report on A4 with the period, branch and generation date.
- **Export CSV**: a file that opens in Excel. Amounts are plain numbers with 2 decimals and no currency sign.

## Who sees which report

| Report | Owner and admin | Manager |
|---|---|---|
| Dashboard | Yes | Yes |
| Sales summary, by item, by category, payment methods | Yes | Yes |
| VAT return | Yes | Yes |
| General journal, trial balance, profit and loss | Yes | No |

## Tips

- Look at the dashboard twice a day: after lunch and after closing.
- Check **Payment methods** against the bank statement every week.
- Don't worry when sales from before and after midnight sit on the same day: they follow the shift's day.
- Reports only include what has reached the server. If a device is offline, its sales show once it reconnects.

## If something goes wrong

- **No data for this period**: change the period.
- **The start date must not be after the end date** or **The period cannot exceed 366 days**: correct the dates.
- **Figures lower than expected**: make sure every POS is online and its **Pending** counter is zero.
- **Trial balance not balanced**: this should never happen. Tell support at once.
