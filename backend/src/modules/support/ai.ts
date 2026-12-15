import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../../kernel/db';
import { scopeWhere } from '../../kernel/query';
import { app, clean, day, limit, tool, type SearchSource, type ToolDef } from '../ai/contract';

// What AI may use from Customer Service (see modules/ai/contract.ts for the boundary): open tickets for Ask AHEAD and smart search.
// Everything runs as the asking person, with their role's scope and row-level security.

export const supportTools: ToolDef[] = [
  tool({
    name: 'open_tickets',
    status: 'Checking support tickets',
    description: 'Open support tickets with number, subject, priority, status, who has it and when it is due to be resolved.',
    module: 'support',
    permission: 'support.ticket.view',
    args: z.object({ priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(), limit: limit(20) }),
    parameters: { type: 'object', properties: { priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] }, limit: { type: 'integer', minimum: 1, maximum: 20 } } },
    run: async (ctx, a) => {
      const rows = await db().supportTicket.findMany({ where: { status: { in: ['new', 'open', 'pending', 'on_hold'] }, ...(a.priority ? { priority: a.priority } : {}), ...scopeWhere(ctx, { owner: ['assigneeId', 'createdBy'] }) }, orderBy: { createdAt: 'asc' }, take: a.limit });
      return {
        data: rows.map((t) => ({ number: t.number, subject: t.subject, priority: t.priority, status: t.status, resolveBy: day(t.resolveDue), opened: day(t.createdAt) })),
        sources: rows.slice(0, 5).map((t) => ({ label: t.number, link: app(`/app/m/support/${t.id}`) })),
      };
    },
  }),
];

export const ticketSearch: SearchSource = {
  types: { ticket: { permission: 'support.ticket.view', owner: true, link: (id) => `/app/m/support/${id}`, label: 'Ticket' } },
  table: Prisma.sql`support_tickets`,
  typeOf: Prisma.sql`'ticket'`,
  where: Prisma.sql`TRUE`,
  alive: Prisma.sql`EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = e.entity_id)`,
  load: async (ids) =>
    (await db().supportTicket.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, subject: true, description: true, category: true, assigneeId: true } })).map((t) => ({
      type: 'ticket' as const, id: t.id, label: `${t.number} · ${t.subject}`, sub: t.category, ownerId: t.assigneeId, text: clean('Support ticket:', t.subject, t.description?.slice(0, 600), t.category),
    })),
};
