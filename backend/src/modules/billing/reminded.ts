import { db } from '../../kernel/db';

// One place that notes "this customer was reminded", for the Dues page's Last reminder column.
// Used by reminders sent from the Dues page, the dashboard's overdue reminders and the payment
// Auto reminders, so all of them show there.

export type ReminderVia = 'whatsapp' | 'sms' | 'email';

export async function noteReminder(tenantId: string, contactId: string, via: ReminderVia) {
  const at = new Date();
  await db().contact.updateMany({ where: { id: contactId, tenantId }, data: { lastRemindedAt: at, lastReminderVia: via } });
  return at;
}
