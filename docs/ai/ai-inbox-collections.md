# AI inbox, Collections and promises to pay: parked (15 Dec 2026)

Rahul chose "AI inbox + collections" as the next piece of AI work on 14 Dec. On 15 Dec, after checking what the app already does, we parked all of it. Only one bug fix was kept.

## Why each piece was dropped

| Idea | Already in the app | Decision |
|---|---|---|
| A Collections page with a Today list | The Dues page (Sales › Dues), with WhatsApp/SMS/Email reminder buttons | Dropped. Dues is the one place. |
| AI inbox item "Remind X" | Auto reminders (Settings › AI) and the Dues buttons | Parked. |
| AI inbox item "Order items" | The low-stock Auto reminder task and the Reorder page | Parked. |
| Customer panel with calls and notes | CRM "Notes, calls and tasks" on the customer, and the customer page for bills and receipts | Dropped. |
| Promises to pay (date, amount, kept or broken) | A note ("will pay ₹10,000 by 17 Dec") plus a CRM follow-up with that date | Dropped. The only extra was the automatic kept/broken check, which is not worth a feature yet. |

## What was kept

**Bug fix:** payment Auto reminders now update the customer's **Last reminder** on the Dues page. Before, they did not. Every reminder path now goes through `backend/src/modules/billing/reminded.ts` (`noteReminder`):
- the Dues buttons;
- the dashboard's "send overdue reminders";
- Auto reminders `invoice_due_reminder` and `invoice_late_reminder`, by email or SMS. A thank-you is not a reminder and does not count.

The test is in `backend/src/__tests__/reminded.test.ts`.

## If this comes back

The code was removed rather than committed: the `collection_notes` table, `/dues/:id` and its notes route, `billing.dues.edit`, and `ai_inbox_*`. Bring an idea back only when it covers something no existing page does, for example a real WhatsApp Business API send. Old wireframes: https://claude.ai/artifact/LyGz2abbxsfNEJ9AKNrff7 (marked parked).
