import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../../kernel/db';
import { scopeWhere } from '../../kernel/query';
import { app, clean, day, limit, tool, type SearchSource, type ToolDef } from '../ai/contract';

// What AI may use from Tasks (see modules/ai/contract.ts for the boundary): tasks for Ask AHEAD and smart search.
// Everything runs as the asking person, with their role's scope and row-level security.

export const taskTools: ToolDef[] = [
  tool({
    name: 'find_tasks',
    status: 'Looking up tasks',
    description: 'Tasks with title, who has it, priority, due date and status. "mine" = tasks given to the person asking.',
    module: 'tasks',
    permission: 'tasks.task.view',
    args: z.object({ whose: z.enum(['mine', 'everyone']).default('mine'), status: z.enum(['open', 'overdue', 'done', 'any']).default('open'), limit: limit(20) }),
    parameters: { type: 'object', properties: { whose: { type: 'string', enum: ['mine', 'everyone'] }, status: { type: 'string', enum: ['open', 'overdue', 'done', 'any'] }, limit: { type: 'integer', minimum: 1, maximum: 20 } } },
    run: async (ctx, a) => {
      const now = new Date();
      const status = a.status === 'open' ? { status: { in: ['todo' as const, 'in_progress' as const] } } : a.status === 'overdue' ? { status: { in: ['todo' as const, 'in_progress' as const] }, dueAt: { lt: now } } : a.status === 'done' ? { status: 'done' as const } : {};
      const rows = await db().task.findMany({ where: { ...status, ...(a.whose === 'mine' ? { assigneeId: ctx.userId } : scopeWhere(ctx, { owner: ['assigneeId', 'createdBy'] })) }, orderBy: [{ dueAt: 'asc' }], take: a.limit });
      const people = await db().user.findMany({ where: { id: { in: rows.map((t) => t.assigneeId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
      return {
        data: rows.map((t) => ({ title: t.title, assignee: people.find((p) => p.id === t.assigneeId)?.name ?? null, priority: t.priority, due: day(t.dueAt), status: t.status })),
        sources: rows.slice(0, 5).map((t) => ({ label: t.title, link: app(`/app/m/tasks/${t.id}`) })),
      };
    },
  }),
];

export const taskSearch: SearchSource = {
  types: { task: { permission: 'tasks.task.view', owner: true, link: (id) => `/app/m/tasks/${id}`, label: 'Task' } },
  table: Prisma.sql`tasks`,
  typeOf: Prisma.sql`'task'`,
  where: Prisma.sql`TRUE`,
  alive: Prisma.sql`EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.entity_id)`,
  load: async (ids) =>
    (await db().task.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, description: true, labels: true, assigneeId: true } })).map((t) => ({
      type: 'task' as const, id: t.id, label: t.title, sub: t.labels.join(', ') || null, ownerId: t.assigneeId, text: clean('Task:', t.title, t.description?.slice(0, 600), t.labels.join(' ')),
    })),
};
