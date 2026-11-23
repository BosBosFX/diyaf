# The Ask Diyaf assistant («اسأل ضياف»)

This chapter is for the owner, the branch manager and managers. **Ask Diyaf** («اسأل ضياف» on the Arabic screen) is an assistant inside the back office. You type a question about your restaurant in Arabic or English, such as "How did today's sales compare with yesterday?", and it gives you a short answer with your real figures, sometimes with a small chart. The **Dashboard** also has a daily card that sums up what changed.

The assistant only reads your figures and never changes anything: it doesn't edit a price, record an expense or cancel an invoice.

## Who can use the assistant?

The assistant follows the same rules as the reports: its answers show what you can see in **Reports**, and no more.

| | Owner | Branch manager (e.g. the Jeddah manager) | Manager with a password | Cashier and kitchen |
|---|---|---|---|---|
| Use the assistant | Yes | Yes | Yes | No |
| Which branch the answers cover | **All branches**, or the branch chosen at the top of the screen | Their branch only | Their branch if tied to one, otherwise all branches | - |
| Profit questions (profit and loss) | Yes | Yes, for their branch | No | - |
| Comparing branches with each other | Yes | No | Only if not tied to a branch | - |
| The daily insight card | Yes | Yes, for their branch | Yes | - |

- An admin who is not tied to a branch is treated like the owner.
- Cashiers and kitchen staff don't use the back office at all, so they never see the assistant. The POS and the kitchen display never use the assistant.
- If the Jeddah branch manager asks about Riyadh Branch, the assistant declines and gives no Riyadh figures.

If the **Ask Diyaf** button isn't in the back office header, the assistant is not turned on for your restaurant. The Diyaf team turns it on.

## Opening the assistant and asking a question

1. Tap **Ask Diyaf** in the back office header. On a phone the button is a small icon with no text.
2. Look at the branch line under the title at the top of the assistant: **All branches**, or a branch such as **Branch: Jeddah Branch**. The answers are about that branch.
3. The first time, you see "Hi, I'm Diyaf" with the **suggested questions** below it. Tap one, or type your question in the "Ask about your sales…" box.
4. Tap **Send** or press **Enter**. For a new line inside the question press **Shift+Enter**.

What you will see:

- A small line saying what the assistant is doing: "Thinking…", then for example "Checking the sales summary…" or "Checking item sales…", then "Writing the answer…".
- Then the answer appears word by word, with the key figure in bold.
- A small chart when it makes the answer clearer, such as net sales for each day of the month.
- Under the answer, suggested follow-up questions; tap one to carry on.

On a computer the assistant opens as a panel at the side of the screen, over the page. On a phone or tablet it slides up from the bottom and fills the screen. Close it with **×** or the **Esc** key. The conversation stays as it was when you close the panel or move to another page, so you find it again when you reopen the assistant.

<!-- SCREENSHOT: /admin, owner, assistant panel open on desktop with the start chips and the scope line "All branches", en -->
<!-- SCREENSHOT: /admin, owner, phone 390 px, assistant bottom sheet with a streamed answer and a bar chart, en -->

### Question length

A question can be up to 500 characters; the box takes no more. Once your question reaches 400 characters, a counter such as `420/500` shows above the box. A short, clear question gets a more precise answer: say the period ("this week", "last month") and the branch if you want a particular one.

### Stopping a long answer

While the answer is appearing, the **Send** button turns into **Stop**. Tap it and the assistant stops; what has appeared stays, with "The answer was cut short." under it.

### New chat

After your first question a **New chat** button appears at the top of the assistant. Tap it to start from scratch. The conversation is also cleared when you sign out or reload the page.

When you change the branch at the top of the screen, a divider appears in the conversation, such as "Now asking about «Jeddah Branch»". The earlier questions stay on screen, but the assistant doesn't build on them after the divider: the questions after it are about the new branch. If you change the branch while an answer is appearing, the answer stops and is marked "The answer was cut short."

## What can I ask?

Ask about your restaurant's figures recorded in Diyaf:

| Topic | Examples |
|---|---|
| Sales | "How did today's sales compare with yesterday?", "How were sales over the last 30 days?", "What's the average ticket this month?" |
| Items and categories | "What were the best-selling items this week?", "Which items sold least this month?", "How were sales split across categories?" |
| Hours and days | "What are the busiest hours of the day?", "Which weekdays sell best?" |
| Payment methods | "How much was card and how much cash this week?" |
| Expenses | "What are this month's expenses by account?" |
| VAT | "How much VAT is due for last month?" |
| Profit | "What was the net profit last month?" (owner and branch manager) |
| Drawer variances | "Were any shifts short this month?" |
| Branches | "Compare the branches this month", "How much did Jeddah Branch sell yesterday?" |

The periods the assistant understands: today, yesterday, this week, last week, last 7 days, this month, last month, last 30 days, last 90 days, this year, or dates from... to... that you give. **The week starts on Sunday.** The longest period is 366 days, as in the reports.

### Example

The owner asks, with **All branches** chosen: "How did today's sales compare with yesterday?"

The assistant answers (illustrative figures):

> Net sales today so far are **4,850.00 SAR** from 92 invoices, 15.2% higher than yesterday (4,210.00 SAR). Today's average ticket is 52.72 SAR.

How did it work that out? The percentage is the difference between two figures from your reports: (4,850.00 − 4,210.00) ÷ 4,210.00 = 15.2%. The average ticket is **Sales** before refunds divided by the number of invoices, as in the **Sales summary**. There were no refunds today, so Sales equals Net sales here: 4,850.00 ÷ 92 = 52.72 SAR. The assistant never estimates or guesses: every figure in its answer comes from your books in Diyaf.

Remember that **Net sales** in Diyaf include VAT. For example a **Chicken Kabsa** at 35.00 SAR is 30.43 SAR net + 4.57 SAR VAT. When you ask about profit, the assistant works it out from the books **excluding VAT**, as in the **Profit and loss** report.

### Asking about one branch

The owner can name the branch in the question, such as "How much did Jeddah Branch sell yesterday?", and the assistant answers for Jeddah Branch even when the choice at the top of the screen is **All branches**. A branch manager always gets their own branch's figures only.

### Follow-up questions

The assistant remembers the latest questions and answers in the same conversation, so you can follow up briefly:

1. "What were the best-selling items this week?"
2. Then: "And last week?"

For every question the assistant goes back to your figures again; it doesn't rely on a figure it gave earlier.

### What it doesn't answer

- What isn't in Diyaf: customer details, staff performance, stock, ingredient costs and sales forecasts. The assistant says the data isn't available and suggests a question it can answer.
- What isn't about your restaurant: general questions, other businesses or personal advice. It declines in one sentence.
- Staff names: the assistant doesn't know them at all. Drawer variances are shown by date and device code only, such as `P02`.
- What your role can't see: for example, a manager who asks about profit is told it isn't available for their role.

## Suggested questions and follow-ups

When you open the assistant, buttons with ready questions appear. Tap one and its text is sent as it is, in the screen language. You only see the questions your role is allowed:

| Suggested question at the start | Shown to |
|---|---|
| "How are today's sales compared with yesterday?" | Everyone |
| "What are the best-selling items this week?" | Everyone |
| "What are our busiest hours?" | Everyone |
| "Compare the branches this month" | The owner, and a manager not tied to a branch |
| "How have sales trended over the last 30 days?" | Everyone |
| "What was the profit last month?" | The owner and the branch manager |

After each answer up to three **follow-up questions** appear, on the same topic the assistant checked for the answer. For example, after a question about items you get questions about items. Besides the starting questions, the follow-ups include:

- "Which items sell least this month?"
- "How were payment methods split this week?"
- "How much did we spend this month, and on what?"
- "What was the VAT last month?"
- "Were there any shift variances this month?"
- "How are the categories doing this month?"
- "Which weekdays are the busiest?"

A follow-up never repeats a suggested question you already tapped in this conversation (including the one sent by **Ask about this**). Questions you type yourself don't count. The list starts afresh after **New chat** or a change of branch at the top of the screen.

## Charts

The assistant adds a small chart when it is clearer than words, at most two per answer:

- **Line chart**: for a trend over time, such as net sales day by day over the last 30 days.
- **Bar chart**: for rankings and comparisons, such as the best-selling items, the hours of the day or the branches.

Diyaf draws the chart straight from your figures, not from the assistant's text, so the chart's figures are the reports' figures. Amounts are in SAR, and dates run in the same direction as the **Last 7 days** chart on the dashboard.

<!-- SCREENSHOT: /admin, owner, assistant answer to the chip "How have sales trended over the last 30 days?" with a line chart, en -->

## The daily insight card on the dashboard

At the top of the **Dashboard**, above the figure cards, the **Diyaf daily insight** card sums up yesterday, for example "Diyaf daily insight · about 22 November 2026". It has a short title, two or three sentences on what changed, and up to three highlighted figures.

Why yesterday? Because it is a complete day. Today is still being sold.

The highlights the card may show:

| Highlight (as shown) | What it means |
|---|---|
| Yesterday vs normal | Yesterday's net sales compared with "normal": the average net sales of the same weekday over the previous four weeks. For example, if yesterday was a Thursday, it is compared with the four Thursdays before it. A Thursday with no invoice at all is left out of the average. This highlight shows only when the difference is 10% or more, up or down |
| Last 7 days vs the 7 before | Net sales of the last 7 days (up to yesterday) compared with the 7 days before them |
| Rising item | The item whose quantity sold grew most in the last 7 days compared with the 7 days before. It shows only if at least 5 were sold in the last 7 days and the quantity grew by 20% or more |
| Best seller yesterday | The item with the largest quantity sold yesterday |
| Peak hour yesterday | The hour with the highest sales yesterday |

Order: "Yesterday vs normal", then "Rising item", then "Peak hour yesterday". If fewer than two of those show, Diyaf adds "Last 7 days vs the 7 before", then "Best seller yesterday". Item quantities are after refunds.

Example (illustrative figures): yesterday was a Thursday with net sales of 6,120.00 SAR. Net sales on the previous four Thursdays were 5,050.00, 5,310.00, 4,980.00 and 5,405.76 SAR, so normal is (5,050.00 + 5,310.00 + 4,980.00 + 5,405.76) ÷ 4 = 5,186.44 SAR. The difference is (6,120.00 − 5,186.44) ÷ 5,186.44 = 18.0%, more than 10%, so "Yesterday vs normal" shows +18%. The card might say: "A stronger Thursday than usual. Net sales yesterday were 6,120.00 SAR, 18.0% above the average of the previous four Thursdays. **Chicken Kabsa** was the best seller."

Diyaf calculates the highlighted figures on the card itself from your sales; the assistant only writes the sentences. The card is written once a day for each choice (All branches, or each branch), and shows in Arabic or English to match the screen language.

### The "Ask about this" button

Tap **Ask about this** on the card: the assistant opens and immediately sends "How are today's sales compared with yesterday?" for the branch chosen at the top of the screen. Then carry on with your own questions.

- If the assistant is still answering an earlier question, it only opens; no new question is sent.
- The button doesn't work without internet, or once the monthly allowance is used up.

### When is the card not shown?

- **A new restaurant or a new branch**: the card needs at least 7 days with invoices in the last 35 days. Until then a faint line shows instead: "The daily insight appears once there are enough sales."
- **The daily insight is not turned on for your restaurant**: the card isn't shown. The Diyaf team turns it on.
- **The monthly allowance is used up**: a faint line such as "Insights resume on 1 December 2026".
- **The assistant is temporarily unavailable, or the insight couldn't be written just now**: the card isn't shown. Diyaf tries again after about a quarter of an hour, when you open the dashboard again.
- **While it is being prepared**: an empty outline of the card shows for a few seconds, then the summary.
- **Without internet**: the last summary the device received shows with the note "Last saved insight (offline)", or the card isn't shown if none has arrived yet.

<!-- SCREENSHOT: /admin, owner, All branches, insight card ready with 3 highlight chips and the "Ask about this" button above the KPI row, en -->

## Where do the answers come from? What if one looks wrong?

The assistant knows only what it reads from Diyaf at the moment you ask, from the same books the reports and the dashboard show. It doesn't read the internet and knows nothing of other restaurants' figures.

Even so, the assistant may understand your question differently, for example as a different period than you meant. So check any figure you will base a decision on:

1. Read the period and the branch the assistant used in its answer.
2. Open the matching report in **Reports** and choose the same period and the same branch.
3. Compare the two figures.

| Your question is about | Open |
|---|---|
| Sales, invoices and the average ticket | **Sales summary** |
| Items | **Sales by item** |
| Categories | **Sales by category** |
| Cash and card | **Payment methods** |
| VAT | **VAT return** |
| Profit | **Profit and loss** |
| Expenses | **Expenses** |
| Branches | **Sales summary** for each branch, then **All branches** |
| Drawer shortages and overages | The shifts' Z reports, and account 5901 Cash over and short in the **General journal** |

Common reasons the two figures differ:

- **A different period**: "this week" starts on Sunday, while "last 7 days" is the seven days up to today.
- **A different branch**: check the branch line in the assistant and the choice at the top of the reports page.
- **Sales that haven't arrived yet**: a device that is offline hasn't sent its sales. The two figures agree once the **Pending** counter is zero on every device.
- **Questions about hours and weekdays**: here the assistant adds up **Sales** before refunds, by business date. So the hours or weekdays for a period add up to the **Sales** column of the **Sales summary** for the same period, not the **Net sales** column. For example, a week with 20,000.00 SAR of sales and 150.00 SAR of refunds: the hours add up to 20,000.00 SAR, and Net sales in the report is 19,850.00 SAR.

If a report figure differs from the assistant's figure for the same period and the same branch, the report is the reference. Tell Diyaf support the question you typed and the time.

> The VAT in the assistant's answers is a summary to help you, not a filed return. Prepare the return from the **VAT return** report with **All branches** chosen, as in [chapter 7](07-accounting.md).

## The assistant needs internet; the POS does not

The assistant only works with an internet connection, because it reads your figures from the server for every question.

- With no connection the note "The assistant needs an internet connection." shows above the text box, and the text box and suggested questions stop working until the connection returns. No question is sent.
- If the connection drops during an answer, what has appeared stays, with "The connection dropped before the answer was complete." under it and a **Try again** button. Diyaf doesn't ask again by itself, so tap the button once you are back online.
- **The POS is never affected**: the cashier keeps taking orders, payments and printing without internet, and the device sends the sales when the connection returns, as in [chapter 2](02-cashier.md).

<!-- SCREENSHOT: /admin, owner, offline, assistant panel with the offline note and the composer disabled, en -->

## The monthly allowance

Each restaurant has a monthly allowance for the assistant, set by the Diyaf team. Every question and every daily insight uses part of it. You see how much you have used as a **percentage**, not as an amount of money.

| Percentage | What you see in the assistant | What happens |
|---|---|---|
| Under 80% | At the bottom of the panel, after the first use in the month: for example "Used of this month's allowance: 35%" | The assistant works normally |
| From 80% | A warning at the top of the panel: "You've used most of this month's assistant allowance" | The assistant works, but go easy on questions |
| 100% | A warning at the top of the panel: "This month's assistant allowance is used up. It renews on" and the date | The text box, the suggested questions and **Ask about this** stop working, and the daily insight pauses, until the first of next month |

Example: on 24 November usage reaches 82%. The assistant still works, and the warning shows instead of the percentage. If it reaches 100% it pauses until 1 December, when the allowance renews by itself.

- If the allowance runs out during an answer, the step in progress finishes, then the assistant stops; what appeared of the answer stays.
- The new month starts in the restaurant's time zone.
- To resume the assistant before the first of the month, the owner asks the Diyaf team to raise the allowance.
- 80% is the usual setting; the Diyaf team may change it.

<!-- SCREENSHOT: /admin, owner, assistant panel with the allowance warning "You've used most of this month's assistant allowance" at 82 %, en -->
<!-- SCREENSHOT: /admin, owner, assistant panel with "This month's assistant allowance is used up. It renews on …", en -->

## What data is sent, and where?

To write its answer, Diyaf sends your question with summed-up figures to an AI company Diyaf works with, currently **OpenAI**. That company writes the text of the answer only. The figures are read by Diyaf from your books and sent to it.

### What is sent

| Sent | Example |
|---|---|
| Your question text, and the latest questions and answers in the same conversation | "What were the best-selling items this week?" |
| Summed-up figures from your reports | Total sales, number of invoices, quantity per item, total per expense account, VAT |
| Item, category and branch names as you wrote them | «كبسة دجاج» (Chicken Kabsa), "Grills", "Jeddah Branch" and its code B02 |
| Expense account names | "Rent", with its total for the month |
| Device codes for drawer variances | "Short 5.00 SAR on P02 on 18 November" |
| Today's date and hour, your role, the branch you are asking about and the screen language | "Owner, all branches, Arabic" |
| An anonymous code that tells your restaurant apart without its name | For abuse monitoring only |

### What is never sent

- Staff names: not the cashier, not who opened or closed the shift, not who approved a drawer variance.
- Customer details. Diyaf doesn't store customer details at all.
- The business's legal name, VAT number, commercial registration or email.
- Expense details: the description, the supplier's name and VAT number, and the reference number.
- The invoices and receipts themselves, line by line.

**Note:** whatever you type in the question is sent as it is. Don't type people's names, phone numbers or any private details in a question.

### What does the company do with this data?

- It does not use it to train its models.
- It keeps it for up to 30 days, only to watch for abuse, then deletes it.
- **The data does not stay in the Kingdom**: it is processed on the company's servers outside Saudi Arabia. If your business's policy doesn't allow that, ask the Diyaf team to turn the assistant off for your restaurant.

### And what does Diyaf keep?

- Diyaf doesn't keep your questions or the answers on the server. The conversation exists only on your screen and is cleared when you sign out or start a new chat.
- Diyaf keeps only the number of questions and the amount used, to work out the monthly allowance.
- The daily insight text is kept so you can see it all day without it being written again, and deleted after 35 days.

At the bottom of the assistant panel there is a short note: "The assistant can make mistakes, so check key figures in the reports. Sent to the provider: aggregated figures, item, category, branch and expense account names, device codes, and your question text. Never staff or customer names.", with a **What data is sent** link that opens this chapter.

## What the assistant doesn't do in this version

- It doesn't carry out any action: it doesn't edit the menu or prices, record an expense or close a shift.
- It doesn't work without internet.
- It doesn't forecast future sales, and knows nothing about stock, ingredient costs, customers or staff performance.
- It doesn't keep conversations for you to come back to later.
- It doesn't file the VAT return and doesn't replace your accountant.
- It doesn't show answers as tables. Answers are short; the full tables are in **Reports**.
- It isn't available to cashiers and kitchen staff, or on the POS or the kitchen display.
- It doesn't keep the data inside the Kingdom.

## Tips

- Start your day with the insight card on the **Dashboard**, then tap **Ask about this** if you want the details.
- Always say the period in your question: "this month" is clearer than "lately".
- If you have more than one branch, choose the branch at the top of the screen before you ask, or name it in the question.
- Before any important decision, such as dropping an item or changing a price, check the figure in the matching report.
- Ask one question at a time. Two questions at once use more and may get a less clear answer.
- If you are near 80% in the middle of the month, rely on the suggested questions and the reports until the allowance renews.

## If something goes wrong

- **The Ask Diyaf button isn't there**: the assistant isn't turned on for your restaurant, or your role is cashier or kitchen. The Diyaf team turns it on for the restaurant.
- **"The assistant is temporarily unavailable. Try again later."**: the service is paused on Diyaf's side right now. Try later. The POS and reports work as usual.
- **"The assistant needs an internet connection." and the text box doesn't work**: there is no internet connection. Wait until it returns.
- **"The connection dropped before the answer was complete." or "Could not reach the server. Check your connection and try again."**: the connection dropped. Tap **Try again** once it is back.
- **"The assistant is busy right now. Try again in a moment." or "The answer took longer than usual. Try again."**: the service is crowded or slow. Tap **Try again** in a moment.
- **"Too many questions in a short time. Wait … seconds and try again."**: the usual limit is 10 questions a minute per user. Wait the number of seconds shown, then send the question again.
- **"You already have a question being answered. Wait for it to finish."**: another question of yours is still being answered, for example in another window or on another device, or three questions from your restaurant are being answered at the same moment. Wait a little, then tap **Try again**.
- **"The answer was cut short."**: either you tapped **Stop** or changed the branch during the answer, or the answer was longer than allowed. In the last case, ask for a smaller part, such as a month instead of a year.
- **"This conversation is too long. Start a new chat."**: tap **New chat** and ask again.
- **"I can't answer that question…" or "The answer could not be completed. Try rephrasing the question."**: rephrase the question about your restaurant's sales, or pick one of the suggested questions.
- **"This month's assistant allowance is used up. It renews on …"**: wait for the date shown, or ask the Diyaf team to raise the allowance.
- **The assistant says the data isn't available**: the question is about something Diyaf doesn't record, such as stock. Pick one of the suggested questions.
- **It says this is outside your branch or not available for your role**: that's expected. The assistant follows the same permissions as the reports.
- **The assistant's figure differs from the report**: check the period, the branch and the **Pending** counter on the devices, as in "What if one looks wrong?" above. The report is the reference.
