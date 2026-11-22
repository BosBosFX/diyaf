# Cashier: orders, payments and receipts

This chapter is for cashiers and managers on the POS. It covers an order from start to printed receipt, refunds, and working without internet.

## Before you start

- The POS works on a tablet or a computer, not on a phone. Hold a small tablet sideways (landscape), or widen the window on a computer. See "Supported devices" in [chapter 1](01-introduction.md).
- Sign in with your PIN. See [chapter 1](01-introduction.md).
- You cannot sell until a shift is open on this device. If no shift is open you see **Open shift**. Enter the **Opening float** (the cash in the drawer) and tap **Open shift**. Details in [chapter 4](04-shifts-cash-drawer.md).
- The shift belongs to the device, not to the person. If a colleague signs in with their PIN, the same shift carries on.

## The sell screen

The POS has five sections at the top:

| Section | What you find there |
|---|---|
| Sell | Categories, items and the cart (the current order) |
| Tables | The table map and each table's status |
| Orders | **Active**, **Paid** and **Closed** orders of this shift |
| Sales | This shift's invoices; refunds start here |
| Shift | Float, cash movements, X report, closing the shift |

The header also shows the connection indicator (**Synced**, **Offline** or **Pending: 3**) and the **Lock** button.

<!-- SCREENSHOT: /pos, sell screen with a cart of 3 items, en -->

## Taking an order

### Dine-in

1. Choose the **Order type**: **Dine-in**.
2. Tap **Choose a table** and pick the table, e.g. `T3`. You can also start from **Tables** by tapping a **Free** table.
3. Enter the number of **Guests** if you like.
4. Tap a category, then an item to add it to the cart.

A table cannot have two open orders at once. If you see **This table already has an open order**, open the existing order from **Tables** or **Orders**.

Table colours on **Tables**:

| Status | Meaning |
|---|---|
| Free | No order on it |
| Occupied | It has an open order |
| Awaiting payment | The cashier tapped **Bill** and is waiting for payment |

<!-- SCREENSHOT: /pos/tables, mix of free, occupied and awaiting payment tables, en -->

### Takeaway

Choose **Takeaway** and add the items. No table is needed.

> You can take payment first: if you tap **Pay** before sending to the kitchen, the order goes to the kitchen automatically when it is paid.

### Delivery

Choose **Delivery** and enter the **Customer name** and **Mobile number** (a Saudi number such as 05XXXXXXXX). A delivery order cannot be saved without them.

### Options and extras

Some items have options. Tapping **Chicken Kabsa**, for example, opens the options sheet:

- **Portion** (Required, Choose 1): Quarter, Half (+18.00 SAR), Whole (+42.00 SAR).
- **Extras** (Optional): Extra Rice (+8.00 SAR), Extra Daqqus Sauce (+2.00 SAR)…
- **Without** (Optional): No Onion, Not Spicy…

Choose, then tap **Add to order**. Example: Chicken Kabsa (35.00 SAR) with a Half portion (+18.00 SAR) = 53.00 SAR.

A **Required** group must be chosen before adding. If you see **Choose the required options**, check the required groups.

<!-- SCREENSHOT: /pos, modifier sheet for Chicken Kabsa with Half selected, en -->

### Changing lines

Tap a line in the cart to open **Line options**:

- **Quantity**: **Increase** or **Decrease**.
- **Edit options**.
- **Note** for the kitchen, e.g. "sauce on the side".
- **Line discount** (see Discounts below).

A line already sent shows **Sent to kitchen**; its quantity, options and note can't be changed. To change it, remove it and add a new line.

## Discounts

### On a line or on the whole order

- Line discount: in **Line options** choose **Line discount**.
- Order discount: tap **Add order discount**.

In the discount window:

1. Choose the **Discount type**: **Percent** or **Amount**.
2. Enter the value.
3. Pick a reason from **Quick reasons**: VIP guest, Staff meal, Delay compensation, Customer complaint, Promotion, Manager discretion. Or type your own in **Reason**.
4. Check the **New total**, then tap **Apply**.

**Apply** stays disabled until the value is above zero and there is a reason. To take a discount off, tap **Remove discount**.

<!-- SCREENSHOT: /pos, discount dialog with preset reason chips, en -->

### When the manager PIN is needed

The owner sets a percentage in Settings (10% by default). If all the discounts on an order add up to more than that share of the order's value before discount, the **Manager approval** window appears.

Example on an order of 63.00 SAR:

| Discount | Value | Share | Manager needed? |
|---|---|---|---|
| 10% | 6.30 SAR | exactly 10% | No |
| 15% | 9.45 SAR | 15% | Yes |
| Amount 10.00 SAR | 10.00 SAR | 15.87% | Yes |

Approval steps: the manager picks their name under **Choose who is approving**, types their PIN under **Enter the manager PIN**, and taps **Approve**.

> If you change any discount after approval, the approval is dropped and must be given again.

## Sending to the kitchen and following it

Tap **Send to kitchen**. You see **Sent to the kitchen** and the order appears on the kitchen display at once. The order gets a number like `P01-7` (the device code, then the order number in this shift).

You can add items later and send again; they reach the kitchen as a new round.

The kitchen status shows on the order in the cart, in **Orders** and in **Tables**:

| Badge | Meaning |
|---|---|
| In kitchen | Received, not started |
| Preparing | The kitchen has started |
| Ready | Ready to serve; you also see a message like **P01-7 ready** |
| Served | The kitchen has handed it over |

## Holding and resuming an order

- Tap **Hold** to put the order aside (e.g. a guest waiting for a friend). You see **Order put on hold**.
- A held order can't be edited. To resume it, open **Orders** and tap **Resume**.

## The bill and "awaiting payment"

When the guest asks for the bill, tap **Bill**. The order becomes **Awaiting payment**, the table status changes, and you return to the table map. To edit the order after that, tap **Reopen**.

> In this version **Bill** prints nothing: it only marks the order as awaiting payment. Show the guest the total on the screen. The printed paper is the tax invoice after payment.

## Cancelling an order

An order can be cancelled **before payment only**:

1. Tap **Cancel order**.
2. Type the **Cancellation reason**.
3. If the order was already sent to the kitchen, the manager PIN is required.
4. Tap **Cancel order** to confirm, or **Keep order** to go back.

A cancelled order gets no invoice and is not counted in sales, but it stays visible in the **Closed** tab with its reason.

## Payment

Tap **Pay**. The **Payment** screen shows the **Amount due**.

<!-- SCREENSHOT: /pos/pay/:orderId, split payment card + cash with change due, en -->

### Cash

1. In the **Cash** row enter the **Cash received**, or tap a quick amount such as **Exact**.
2. The system works out the **Change due**.
3. Tap **Confirm payment**.

Example: the order is 63.00 SAR and the guest gives you 100.00 SAR, so the change is 37.00 SAR.

### Card

Diyaf does not connect to the card terminal. Complete the payment on the bank's terminal first, then record it in Diyaf:

1. Tap **Card · remaining amount** (the button shows the amount still owed). The system adds one card row for what is left; any amount you already typed, such as cash, stays as it is. The button disappears once nothing is owed.
2. You can type the **Card reference / last 4 digits (optional)**.
3. Tap **Confirm payment**.

A card gives no change, and a card amount can't be more than what remains.

### Split payment

You can split the amount between card and cash:

1. Tap **Add card** and enter the card amount.
2. Tap **Add cash** and enter the **Cash received**.
3. Watch **Remaining** until it is zero, then tap **Confirm payment**.

Example on a 63.00 SAR order: card 40.00 SAR and cash received 50.00 SAR. After the card, 23.00 SAR remains, so the change is 27.00 SAR.

Only one cash payment is allowed per order.

## The receipt and printing

After **Confirm payment** the system issues a simplified tax invoice and shows the receipt screen. If **Print receipt automatically** is on in the payment screen, the print window opens at once; the device remembers your choice.

Receipt screen buttons:

- **Print**: prints the receipt.
- **Reprint**: prints a copy marked **نسخة / COPY**.
- **New order**: back to the sell screen.

The receipt always prints in both languages and carries a QR code. What's on it? See [chapter 8](08-zatca-e-invoicing.md).

<!-- SCREENSHOT: /pos/receipt/:invoiceId, 80 mm receipt preview with QR, en -->

> Printer settings on the tablet: in the print window choose the printer, paper size **80 mm roll**, margins **None**, scale **100%**.

## Refunds (credit notes)

A refund in Diyaf is always **full**, of a paid order. It issues a **credit note** that cancels the effect of the original invoice.

1. Open **Sales**.
2. Search with **Search by invoice number**, or pick it from the list.
3. Tap **Refund**.
4. Type the **Refund reason**. It is printed on the credit note.
5. Tap **Continue to manager approval**; the manager enters their PIN.
6. You see **Refund completed** and can print the **Credit note**.

The printed credit note shows two numbers: its own under **Credit note No.**, and the number of the invoice it cancels on the **Original invoice** line.

The money goes back the same way it was paid: cash from the drawer, card on the bank's terminal (do the card refund on the bank's terminal yourself).

Refund rules:

- On the **same device** that took the payment.
- With a shift open on this device.
- **Sales** lists the **current shift's** invoices only, so an invoice from an earlier shift can't be refunded from this screen.
- An order can't be refunded twice.

What happens in the books on a refund? See [chapter 7](07-accounting.md).

## Working without internet

If the internet drops you see **Offline** and the message: "You're offline. Orders are saved on this device and sync automatically when the connection returns."

What works offline: taking orders, payment, printing the receipt with its QR, refunds, cash movements and closing the shift.

What needs a connection:

- Orders reaching the kitchen display, and kitchen status updates.
- The back office and reports.

When the connection returns, the device sends what it saved automatically; the **Pending** counter goes down and disappears, then **Synced** shows.

> Don't clear the browser data or reset the device while **Pending** is above zero: those sales exist only on this device.

## Tips

- Send the order to the kitchen early, and add the rest later as a new round.
- Use **Card · remaining amount** to save time, but only after the bank's terminal approves the payment.
- Pick discount reasons from the quick reasons; it makes discount reports clearer.
- Finish or cancel open orders before the end of the shift: they block the close.

## If something goes wrong

- **Open a shift first**: no shift is open. See [chapter 4](04-shifts-cash-drawer.md).
- **Choose a table for dine-in**: choose a table or change the order type.
- **Delivery needs the customer's name and mobile number**: complete the customer details.
- **A manager approval is required**: the discount is above the limit; the manager PIN is needed.
- **Set the VAT number in settings first**: no invoice can be issued without the restaurant's VAT number. Ask the owner to add it.
- **Sync failed: 1**: tap the indicator to see why, then **Retry**. If it keeps failing, tell the manager.
- **The receipt doesn't print, or prints at the wrong width**: check the printer settings (80 mm roll, no margins, 100%).
- **I can't find an item or category on the screen**: it may be hidden in your branch because it isn't available there, or stopped in the whole restaurant. Ask the manager. See [chapter 11](11-branches.md).
