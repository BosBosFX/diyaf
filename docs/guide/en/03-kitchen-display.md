# Kitchen display

This chapter is for kitchen staff and whoever supervises them. The kitchen display shows orders the moment the POS sends them, so no paper tickets are needed.

## Opening the kitchen display

1. On a device registered as a kitchen display, pick your name on **Who is working?**, enter your PIN and tap **Sign in**.
2. The **Kitchen display** opens.
3. Tap **Tap to enable sound** once, so the device beeps when a new order arrives.

> The kitchen display needs a tablet or a computer screen and does not open on a phone. Hold a small tablet sideways (landscape), or widen the window on a computer. See "Supported devices" in [chapter 1](01-introduction.md).

The header shows the **Station**, the connection state (**Live** when connected), the sound button (**Sound on** or **Muted**), **Recall**, and who is **Signed in as**.

<!-- SCREENSHOT: /kds, three columns with tickets in each, en -->

## What a ticket shows

Each ticket is one order (or its part for one station) and shows:

- The order number, e.g. `P01-7`.
- The order type: dine-in with the table name and guests, takeaway, or delivery with the customer name.
- The items and quantities, with their options (e.g. "Half", "No Onion") and notes under each.
- The **Order note**, if any.
- A timer since the order was sent.

## Stations and filtering

Each menu item belongs to a station, such as Grill, Kitchen, Cold & Salads or Drinks Bar.

- In the **Station** list choose your station to see only its tickets, or **All stations**.
- Items with no station show on every screen under **General**.
- If an order has items for more than one station, each station gets its part, with a note like **Part of an order split across 2 stations**.

Example: an order with "Mixed Grill", "Hummus" and "Lemon Mint" shows on three stations: Grill, Cold & Salads and Drinks Bar.

## The workflow

The screen has three columns: **New**, **Preparing**, **Ready**.

1. The order arrives in **New** with a sound.
2. When you start, tap **Start**: it moves to **Preparing**.
3. When it's done, tap **Ready**: it moves to **Ready**, and the cashier sees a message like **P01-7 ready**.
4. When it's handed over, tap **Mark served**: the ticket leaves the board, and the cashier sees **Served**.

You can also tap one item inside a ticket to update it alone (**Start item**, then **Item ready**). This helps when some items are ready before others.

Steps only move forward. If new items are added to an earlier order, the ticket goes back to **New** until the new items are ready.

> Cashiers cannot update tickets. Kitchen staff, managers and owners can.

## Timer colours

| Time since sent | Timer colour |
|---|---|
| Under 10 minutes | Normal |
| 10 to 20 minutes | Sand (warning) |
| 20 minutes or more | Red (late) |

## When a ticket leaves, and Recall

A ticket stays on the board until it is ready. After that it leaves at the first of these:

- When you tap **Mark served**.
- When the order is paid, if it became ready before payment.
- 5 minutes after **Ready**.

To see a ticket that left, tap **Recall**. The list **Recently cleared tickets** (last 30 minutes) opens. Tap **Bring back** and the ticket returns to **Ready** on your screen for 5 minutes. Recall is for viewing only and changes nothing in the order.

A cancelled order leaves the board at once.

## Connection

The kitchen display needs the internet. If the connection drops you see: "Reconnecting. The board shows the last known state and actions are paused." Tickets stay visible but greyed, and buttons pause until the connection returns; then the board updates by itself.

If the POS is offline, orders sent during the outage reach the kitchen when the POS is back online.

## Tips

- Leave the screen open for the whole service. The kitchen display never locks itself.
- Tap **Start** when you really start: it helps the cashier answer "when will my order be ready?".
- Set the **Station** once on each screen; the device remembers it.

## If something goes wrong

- **No sound**: tap **Tap to enable sound** and make sure the button doesn't show **Muted**.
- **This user cannot update tickets**: a cashier is signed in. Sign in with a kitchen or manager PIN.
- **This ticket is no longer on the board**: its items were removed or it was already cleared. Carry on.
- **The order was cancelled**: the cashier cancelled it; don't prepare it.
- **Orders don't arrive**: check the connection indicator in the header, and that the right **Station** is chosen, or choose **All stations**.
