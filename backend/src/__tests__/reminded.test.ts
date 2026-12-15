import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma, db, withPlatform } from '../kernel/db';
import type { TenantCtx } from '../kernel/context';
import { markReminded } from '../modules/billing/gstFiles';
import { sendOverdueReminders } from '../modules/tenancy/messages';
import { notePaymentReminder } from '../modules/automation/engine';

// Every reminder shows as the customer's Last reminder on the Dues page: sent from the Dues page,
// from the dashboard, or by a payment Auto reminder. Runs in a rolled-back transaction.

class Rollback extends Error {}
async function rolledBack(fn: () => Promise<void>) {
  try {
    await withPlatform(async () => { await fn(); throw new Rollback(); }, { kind: 'platform' }, { timeoutMs: 120_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}
afterAll(() => prisma.$disconnect());

describe('Last reminder on the Dues page', () => {
  it('is set by the Dues buttons, the dashboard and payment Auto reminders, but not by a thank-you', async () => {
    await rolledBack(async () => {
      const n = String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
      const owner = await db().user.create({ data: { name: 'Owner', email: `rem-${n}@example.test`, mobile: `+917${n}` } });
      const tenant = await db().tenant.create({ data: { name: `Reminders ${n}`, industryKey: 'general', templateVersion: 1, ownerUserId: owner.id, billingStateCode: '09' } });
      const ctx: TenantCtx = { kind: 'tenant', tenantId: tenant.id, userId: owner.id, memberId: randomUUID(), roleId: randomUUID(), sessionId: randomUUID(), branchIds: [], scope: 'all' };
      const customer = (name: string, email?: string) => db().contact.create({ data: { tenantId: tenant.id, type: 'customer', name, email } });
      const rao = await customer('Rao Office Supplies', `rao-${n}@example.test`);
      const mehta = await customer('Mehta Stores');
      const kapoor = await customer('Kapoor General Store', `kapoor-${n}@example.test`);
      const past = new Date(Date.now() - 20 * 86_400_000);
      const inv = await db().salesDocument.create({
        data: {
          tenantId: tenant.id, kind: 'invoice', status: 'issued', number: `INV-${n}`, contactId: rao.id, buyer: { name: 'Rao', email: rao.email }, issueDate: past, dueDate: past,
          taxablePaise: 50_000n, totalPaise: 50_000n,
          lines: { create: [{ tenantId: tenant.id, description: 'Goods', quantity: '1.000', unitPricePaise: 50_000n, taxablePaise: 50_000n, gstRateBp: 0, totalPaise: 50_000n }] },
        },
      });
      const last = async (id: string) => db().contact.findUniqueOrThrow({ where: { id }, select: { lastRemindedAt: true, lastReminderVia: true } });

      await markReminded(ctx, mehta.id, 'whatsapp');
      expect((await last(mehta.id)).lastReminderVia).toBe('whatsapp');

      expect((await sendOverdueReminders(tenant.id, [inv.id])).sent).toBe(1);
      expect(await last(rao.id)).toMatchObject({ lastReminderVia: 'email', lastRemindedAt: expect.any(Date) });

      const rec = (contactId: string) => ({ entity: 'invoice' as const, id: inv.id, values: {}, ownerUserId: null, customer: { name: 'x', email: null, phone: '9876543210' }, contactId, appLink: '', publicLink: null });
      await notePaymentReminder({ tenantId: tenant.id, templateKey: 'payment_thanks_customer' }, rec(kapoor.id), 'sms');
      expect((await last(kapoor.id)).lastRemindedAt).toBeNull();
      await notePaymentReminder({ tenantId: tenant.id, templateKey: 'invoice_late_reminder' }, rec(kapoor.id), 'sms');
      expect((await last(kapoor.id)).lastReminderVia).toBe('sms');
    });
  });
});
