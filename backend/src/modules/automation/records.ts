import { env } from '../../config/env';
import { db } from '../../kernel/db';
import type { AutomationEntity } from '../../contracts/automation';

// The record a rule acts on, read fresh when the run starts: values for conditions, words for
// messages, who owns it, and how to reach the customer. Read inside the business's transaction.

export interface LoadedRecord {
  entity: AutomationEntity;
  id: string;
  /** For conditions (numbers stay numbers, dates are YYYY-MM-DD) */
  values: Record<string, string | number | null>;
  /** The person "the record's owner" means */
  ownerUserId: string | null;
  customer: { name: string | null; email: string | null; phone: string | null };
  /** The customer contact behind an invoice, so a payment reminder shows on the Dues page */
  contactId?: string | null;
  /** Inside the app, for the team */
  appLink: string;
  /** A link the customer can open, if there is one */
  publicLink: string | null;
}

const DAY = 86_400_000;
const istDate = (d: Date | null) => (d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10) : null);
const istTime = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16);
const ampm = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const rupees = (paise: bigint | number | null) => (paise == null ? null : Number(paise) / 100);
const today = () => istDate(new Date())!;
const app = (path: string) => `${env.APP_URL}${path}`;

export async function loadRecord(entity: AutomationEntity, id: string): Promise<LoadedRecord | null> {
  switch (entity) {
    case 'invoice': {
      const d = await db().salesDocument.findFirst({ where: { id, kind: 'invoice' } });
      if (!d) return null;
      const buyer = (d.buyer ?? {}) as { name?: string; email?: string; phone?: string };
      const due = istDate(d.dueDate);
      const balance = Number(d.totalPaise - d.paidPaise - d.creditedPaise);
      return {
        entity, id,
        values: {
          number: d.number, customer: buyer.name ?? null, amount: rupees(d.totalPaise), balance: balance / 100, due_date: due,
          days_overdue: due && due < today() ? Math.round((Date.parse(today()) - Date.parse(due)) / DAY) : 0, status: d.status,
        },
        ownerUserId: d.createdBy,
        customer: { name: buyer.name ?? null, email: buyer.email ?? null, phone: buyer.phone ?? null },
        contactId: d.contactId,
        appLink: app(`/app/m/billing/${id}`),
        publicLink: d.shareToken ? app(`/d/${d.shareToken}`) : null,
      };
    }
    case 'lead': {
      const c = await db().contact.findFirst({ where: { id, type: 'lead' } });
      if (!c) return null;
      return {
        entity, id,
        values: { customer: c.name, company: c.companyName, source: c.leadSource, value: rupees(c.valuePaise), follow_up: istDate(c.followUpOn), status: c.leadStatus },
        ownerUserId: c.ownerId,
        customer: { name: c.name, email: c.email, phone: c.phone },
        appLink: app(`/app/m/crm/${id}`),
        publicLink: null,
      };
    }
    case 'ticket': {
      const t = await db().supportTicket.findUnique({ where: { id } });
      if (!t) return null;
      const c = t.contactId ? await db().contact.findUnique({ where: { id: t.contactId }, select: { name: true, email: true, phone: true } }) : null;
      return {
        entity, id,
        values: { number: t.number, subject: t.subject, customer: c?.name ?? t.guestName, category: t.category, channel: t.channel, priority: t.priority, status: t.status, resolve_due: istDate(t.resolveDue) },
        ownerUserId: t.assigneeId,
        customer: { name: c?.name ?? t.guestName, email: c?.email ?? t.guestEmail, phone: c?.phone ?? t.guestPhone },
        appLink: app(`/app/m/support/${id}`),
        publicLink: null,
      };
    }
    case 'task': {
      const t = await db().task.findUnique({ where: { id } });
      if (!t) return null;
      return {
        entity, id,
        values: { title: t.title, priority: t.priority, status: t.status, due_date: istDate(t.dueAt) },
        ownerUserId: t.assigneeId ?? t.createdBy,
        customer: { name: null, email: null, phone: null },
        appLink: app(`/app/m/tasks/${id}`),
        publicLink: null,
      };
    }
    case 'appointment': {
      const a = await db().appointment.findUnique({ where: { id } });
      if (!a) return null;
      const c = a.contactId ? await db().contact.findUnique({ where: { id: a.contactId }, select: { name: true, email: true, phone: true } }) : null;
      return {
        entity, id,
        values: { title: a.title.split(' · ')[0], customer: c?.name ?? a.guestName, date: istDate(a.startAt), time: ampm(istTime(a.startAt)), status: a.status },
        ownerUserId: a.createdBy ?? a.staffId,
        customer: { name: c?.name ?? a.guestName, email: c?.email ?? null, phone: c?.phone ?? a.guestPhone },
        appLink: app('/app/m/bookings'),
        publicLink: null,
      };
    }
  }
}

/** The newest record of a kind, to test a rule on when none is chosen */
export async function latestRecordId(entity: AutomationEntity): Promise<string | null> {
  const pick = { select: { id: true }, orderBy: { createdAt: 'desc' as const } };
  switch (entity) {
    case 'invoice':
      return (await db().salesDocument.findFirst({ where: { kind: 'invoice', status: { not: 'draft' } }, ...pick }))?.id ?? null;
    case 'lead':
      return (await db().contact.findFirst({ where: { type: 'lead' }, ...pick }))?.id ?? null;
    case 'ticket':
      return (await db().supportTicket.findFirst(pick))?.id ?? null;
    case 'task':
      return (await db().task.findFirst(pick))?.id ?? null;
    case 'appointment':
      return (await db().appointment.findFirst({ where: { kind: 'appointment' }, ...pick }))?.id ?? null;
  }
}

/** Records whose date field falls on one India day (date triggers) */
export async function recordsOnDay(entity: AutomationEntity, field: string, day: string): Promise<string[]> {
  // An India day runs from 18:30 UTC the day before; date-only columns are stored at 00:00 UTC
  const from = new Date(Date.parse(`${day}T00:00:00+05:30`));
  const to = new Date(from.getTime() + DAY);
  const dateOnly = { gte: new Date(`${day}T00:00:00Z`), lt: new Date(Date.parse(`${day}T00:00:00Z`) + DAY) };
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const take = 2000;
  if (entity === 'invoice' && field === 'due_date') return ids(await db().salesDocument.findMany({ where: { kind: 'invoice', status: { in: ['issued', 'partially_paid'] }, dueDate: dateOnly }, select: { id: true }, take }));
  if (entity === 'lead' && field === 'follow_up') return ids(await db().contact.findMany({ where: { type: 'lead', followUpOn: dateOnly }, select: { id: true }, take }));
  if (entity === 'ticket' && field === 'resolve_due') return ids(await db().supportTicket.findMany({ where: { resolveDue: { gte: from, lt: to } }, select: { id: true }, take }));
  if (entity === 'task' && field === 'due_date') return ids(await db().task.findMany({ where: { dueAt: { gte: from, lt: to }, status: { in: ['todo', 'in_progress'] } }, select: { id: true }, take }));
  if (entity === 'appointment' && field === 'date') return ids(await db().appointment.findMany({ where: { kind: 'appointment', startAt: { gte: from, lt: to } }, select: { id: true }, take }));
  return [];
}

/** The record an event is about */
export function eventRecordId(payload: Record<string, unknown>): string | null {
  const id = payload.documentId ?? payload.contactId ?? payload.ticketId ?? payload.taskId ?? payload.appointmentId;
  return typeof id === 'string' ? id : null;
}
