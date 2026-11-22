# E-invoicing (ZATCA)

This chapter is for the owner and managers. It explains what Diyaf prints on every receipt to meet the e-invoicing requirements of the Zakat, Tax and Customs Authority (ZATCA), and what it does not do in this version.

## The simplified tax invoice

A restaurant's sales to individuals use a **simplified tax invoice**. In Diyaf every sales receipt is a simplified invoice, titled **فاتورة ضريبية مبسطة / Simplified Tax Invoice**.

The invoice is issued the moment you tap **Confirm payment**, even without internet, because the device creates and prints it itself.

## What is on the receipt

The receipt **always prints in both languages**, whatever the screen language, and contains:

- The restaurant's name and logo, **VAT No.**, **CR No.**, and the branch name, **Phone** and address. The CR and VAT number belong to the business and are the same for every branch. See [chapter 11](11-branches.md).
- **Invoice No.** (on a credit note: **Credit note No.**), **Date** and **Time** (e.g. 3:04 م / PM).
- **Order No.**, **Order type** (Dine-in, Takeaway, Delivery), **Table** and **Guests** or **Customer**, and **Cashier**.
- The items: **Item**, **Qty**, **Price**, **Amount**, with options and discounts.
- **Subtotal**, **Discount**, **Total excl. VAT**, **VAT** and **Total incl. VAT**.
- The payment method, **Tendered** and **Change**.
- The line **Prices include VAT**.
- The QR code.
- The receipt footer from Settings.

For the chapter 7 order: Total excl. VAT 54.78 SAR, VAT 8.22 SAR, Total incl. VAT 63.00 SAR.

## The QR code

The QR code on the receipt carries five pieces of information in the format ZATCA requires for Phase 1:

1. The seller's name.
2. The seller's VAT number.
3. The invoice date and time.
4. The invoice total including VAT.
5. The VAT amount.

Anyone can scan it with ZATCA's invoice reader app to check these details.

The seller's name and VAT number in the QR code are the business's name and VAT number, the same in every branch.

## Invoice numbers per device

An invoice number is the device code followed by a six-digit sequence: `P01-000001`, `P01-000002`, and so on.

Why a separate sequence per device? Because devices issue invoices without internet. If two devices shared one sequence, they could give two invoices the same number. This way a number is never repeated and the sequence never jumps.

- A credit note takes the next number in the same device's sequence.
- If a device is reset or registered again, it gets a new code (e.g. `P02`) and a new sequence. The old invoices stay safe on the server.
- Device codes never repeat across branches, so an invoice number never repeats anywhere in the business.
- The demo's historical invoices carry the code `H01` in Riyadh Branch, e.g. `H01-000123`, and `H02` in Jeddah Branch, e.g. `H02-000045`.

## The order number is not the invoice number

| | Order number | Invoice number |
|---|---|---|
| Example | `P01-7` | `P01-000042` |
| Purpose | Called out by kitchen and cashier | The tax document |
| Starts again | Every shift | Never |
| Cancelled order | Keeps its number | Gets no invoice |

## The credit note

A refund issues a **إشعار دائن / Credit Note** that shows the **Original invoice**, the **Reason** and the amount **Refunded**.

The credit note has its own number in the device's sequence, printed under **رقم الإشعار / Credit note No.** (not "Invoice No."), while the number of the invoice it cancels shows on the **الفاتورة الأصلية / Original invoice** line. For example, credit note `P01-000043` cancels original invoice `P01-000042`.

The original invoice is never edited or deleted; the credit note cancels its effect. See [chapter 2](02-cashier.md).

The credit note also prints its own QR code, with its own date, total and VAT.

## Ready for Phase 2

With every invoice Diyaf stores what Phase 2 (integration) will need: a unique invoice ID, its number in the device's sequence, and the "fingerprint" of the previous invoice plus its own. This links each device's invoices into one chain, so any change to an old invoice breaks the chain and shows.

## What this version does not do

- It **does not send invoices to ZATCA's Fatoora platform** and does not sign them electronically (Phase 2, integration).
- It does not issue full tax invoices for businesses (B2C only, no buyer name and VAT number).
- It does not file the VAT return.

Check with your accountant what your business must do and by when.

## Tips

- Enter the correct **VAT number** in Settings before the first sale: it shows on the receipt and in the QR code.
- Scan the QR on your first receipt with ZATCA's reader app to check it.
- Never clear the browser data on a device with unsynced sales: they are issued invoices.

## If something goes wrong

- **Set the VAT number in settings first**: no invoices without a VAT number. Add it in **Settings**.
- **The QR won't scan**: check the print is sharp (80 mm roll, scale 100%) and the printer head is clean.
- **The invoice number does not match this device** in a sync message: tell support and don't reset the device.
