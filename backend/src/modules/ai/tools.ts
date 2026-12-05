import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { db } from '../../kernel/db';
import { loadTeamUsers, scopeSql, scopeWhere } from '../../kernel/query';
import type { TenantCtx } from '../../kernel/context';
import type { ModuleKey } from '../../contracts/modules';
import { getRolePermissions } from '../access/service';
import { getEntitlements } from '../licensing/entitlements';
import type { ToolSpec } from './providers/openaiCompatible';

// Ask AHEAD's tools: one registry, read only. Each tool runs as the asking person, with the data
// scope their role has for its permission (own / team / branch / all) and row-level security, and
// returns plain facts plus links. The model never sees the database; nothing here writes.

export interface Source {
  label: string;
  link: string;
}

export interface ToolResult {
  data: unknown;
  sources: Source[];
}

interface ToolDef<A extends z.ZodTypeAny> {
  name: string;
  /** Shown while it runs: "Looking up invoices" */
  status: string;
  description: string;
  module: ModuleKey;
  permission: string;
  args: A;
  parameters: Record<string, unknown>;
  run: (ctx: TenantCtx, args: z.infer<A>) => Promise<ToolResult>;
}

const DAY = 86_400_000;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const monthStart = () => `${istToday().slice(0, 7)}-01`;
const rupees = (paise: bigint | number | null | undefined) => `₹${(Number(paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10) : null);
const app = (path: string) => `${env.APP_URL}${path}`;
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** From/to as India days, inclusive; default this month */
const range = (a: { from?: string; to?: string }) => {
  const from = a.from ?? monthStart();
  const to = a.to ?? istToday();
  return { from, to, gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(Date.parse(`${to}T00:00:00+05:30`) + DAY) };
};
const dateOnlyRange = (a: { from?: string; to?: string }) => {
  const r = range(a);
  return { ...r, gte: new Date(`${r.from}T00:00:00Z`), lt: new Date(Date.parse(`${r.to}T00:00:00Z`) + DAY) };
};
const PERIOD = { from: { type: 'string', description: 'First day, YYYY-MM-DD (default: 1st of this month)' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD (default: today)' } };
const Period = { from: Day.optional(), to: Day.optional() };
const limit = (max: number) => z.number().int().min(1).max(max).default(Math.min(10, max));

const tools = [
  {
    name: 'sales_summary',
    status: 'Adding up sales',
    description: 'Total sales (invoiced amount incl. GST), number of invoices, GST, money collected in the period, and what customers owe now.',
    module: 'billing',
    permission: 'billing.invoice.view',
    args: z.object(Period),
    parameters: { type: 'object', properties: PERIOD },
    run: async (ctx, a) => {
      const r = range(a);
      const where = { kind: 'invoice' as const, status: { notIn: ['draft' as const, 'cancelled' as const] }, issueDate: { gte: dateOnlyRange(a).gte, lt: dateOnlyRange(a).lt }, ...scopeWhere(ctx) };
      const [agg, paid, open] = await Promise.all([
        db().salesDocument.aggregate({ where, _sum: { totalPaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true }, _count: true }),
        db().payment.aggregate({ where: { paidOn: { gte: dateOnlyRange(a).gte, lt: dateOnlyRange(a).lt }, reversesId: null, ...scopeWhere(ctx) }, _sum: { amountPaise: true }, _count: true }),
        db().salesDocument.findMany({ where: { kind: 'invoice', status: { in: ['issued', 'partially_paid'] }, ...scopeWhere(ctx) }, select: { totalPaise: true, paidPaise: true, creditedPaise: true } }),
      ]);
      const gst = Number(agg._sum.cgstPaise ?? 0) + Number(agg._sum.sgstPaise ?? 0) + Number(agg._sum.igstPaise ?? 0);
      return {
        data: {
          period: `${r.from} to ${r.to}`,
          invoices: agg._count,
          sales: rupees(agg._sum.totalPaise),
          gst: rupees(gst),
          collected: rupees(paid._sum.amountPaise),
          receipts: paid._count,
          owedByCustomersNow: rupees(open.reduce((t, d) => t + Number(d.totalPaise - d.paidPaise - d.creditedPaise), 0)),
        },
        sources: [{ label: 'Invoices', link: app('/app/m/billing') }],
      };
    },
  } satisfies ToolDef<z.ZodObject<typeof Period>>,

  {
    name: 'find_invoices',
    status: 'Looking up invoices',
    description: 'List invoices with number, date, customer, total, amount still due, due date and status. Filter by customer name, status or period.',
    module: 'billing',
    permission: 'billing.invoice.view',
    args: z.object({ ...Period, customer: z.string().max(80).optional(), status: z.enum(['unpaid', 'part_paid', 'paid', 'overdue', 'any']).default('any'), limit: limit(20) }),
    parameters: {
      type: 'object',
      properties: { ...PERIOD, customer: { type: 'string', description: 'Part of the customer name' }, status: { type: 'string', enum: ['unpaid', 'part_paid', 'paid', 'overdue', 'any'] }, limit: { type: 'integer', minimum: 1, maximum: 20 } },
    },
    run: async (ctx, a) => {
      const today = new Date(`${istToday()}T00:00:00Z`);
      const status =
        a.status === 'unpaid' ? { status: { in: ['issued' as const, 'partially_paid' as const] } }
        : a.status === 'part_paid' ? { status: 'partially_paid' as const }
        : a.status === 'paid' ? { status: 'paid' as const }
        : a.status === 'overdue' ? { status: { in: ['issued' as const, 'partially_paid' as const] }, dueDate: { lt: today } }
        : { status: { notIn: ['draft' as const, 'cancelled' as const] } };
      const period = a.from || a.to ? { issueDate: { gte: dateOnlyRange(a).gte, lt: dateOnlyRange(a).lt } } : {};
      const rows = await db().salesDocument.findMany({
        where: { kind: 'invoice', ...status, ...period, ...(a.customer ? { buyer: { path: ['name'], string_contains: a.customer, mode: 'insensitive' } } : {}), ...scopeWhere(ctx) } as Prisma.SalesDocumentWhereInput,
        orderBy: { issueDate: 'desc' },
        take: a.limit,
      });
      return {
        data: rows.map((d) => ({ number: d.number, date: day(d.issueDate), customer: (d.buyer as { name?: string }).name ?? null, total: rupees(d.totalPaise), due: rupees(d.totalPaise - d.paidPaise - d.creditedPaise), dueDate: day(d.dueDate), status: d.status })),
        sources: rows.map((d) => ({ label: d.number ?? 'Invoice', link: app(`/app/m/billing/${d.id}`) })),
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,

  {
    name: 'customer_dues',
    status: 'Checking what customers owe',
    description: 'Customers who owe money now, largest first: amount due, number of unpaid invoices and the oldest due date.',
    module: 'billing',
    permission: 'billing.invoice.view',
    args: z.object({ customer: z.string().max(80).optional(), limit: limit(20) }),
    parameters: { type: 'object', properties: { customer: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } } },
    run: async (ctx, a) => {
      const rows = await db().$queryRaw<{ contact_id: string | null; name: string | null; due: bigint; invoices: bigint; oldest: Date | null }[]>`
        SELECT d.contact_id, max(d.buyer->>'name') AS name, sum(d.total_paise - d.paid_paise - d.credited_paise)::bigint AS due, count(*)::bigint AS invoices, min(d.due_date) AS oldest
          FROM sales_documents d
         WHERE d.kind = 'invoice' AND d.status IN ('issued', 'partially_paid') ${scopeSql(ctx, ['d.created_by'], 'd.branch_id')}
           ${a.customer ? Prisma.sql`AND d.buyer->>'name' ILIKE ${`%${a.customer}%`}` : Prisma.empty}
         GROUP BY d.contact_id HAVING sum(d.total_paise - d.paid_paise - d.credited_paise) > 0
         ORDER BY due DESC LIMIT ${a.limit}`;
      return {
        data: rows.map((r) => ({ customer: r.name, due: rupees(r.due), unpaidInvoices: Number(r.invoices), oldestDueDate: day(r.oldest) })),
        sources: [{ label: 'Dues', link: app('/app/m/billing/dues') }],
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,

  {
    name: 'top_items',
    status: 'Finding best sellers',
    description: 'Products or services that sold the most in the period, by amount (incl. GST) or quantity.',
    module: 'billing',
    permission: 'billing.invoice.view',
    args: z.object({ ...Period, by: z.enum(['amount', 'quantity']).default('amount'), limit: limit(10) }),
    parameters: { type: 'object', properties: { ...PERIOD, by: { type: 'string', enum: ['amount', 'quantity'] }, limit: { type: 'integer', minimum: 1, maximum: 10 } } },
    run: async (ctx, a) => {
      const r = dateOnlyRange(a);
      const rows = await db().$queryRaw<{ name: string; unit: string; qty: string; amount: bigint }[]>`
        SELECT min(l.description) AS name, min(l.unit) AS unit, sum(l.quantity)::text AS qty, sum(l.total_paise)::bigint AS amount
          FROM sales_document_lines l JOIN sales_documents d ON d.id = l.document_id
         WHERE d.kind = 'invoice' AND d.status NOT IN ('draft', 'cancelled') AND d.issue_date >= ${r.gte} AND d.issue_date < ${r.lt} ${scopeSql(ctx, ['d.created_by'], 'd.branch_id')}
         GROUP BY coalesce(l.item_id::text, l.description)
         ORDER BY ${a.by === 'quantity' ? Prisma.sql`sum(l.quantity)` : Prisma.sql`sum(l.total_paise)`} DESC LIMIT ${a.limit}`;
      return {
        data: { period: `${r.from} to ${r.to}`, items: rows.map((x) => ({ item: x.name, quantity: `${Number(x.qty)} ${x.unit}`, amount: rupees(x.amount) })) },
        sources: [{ label: 'Sales reports', link: app('/app/m/sales/reports') }],
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,

  {
    name: 'stock_levels',
    status: 'Checking stock',
    description: 'Stock on hand for items that track stock, with the reorder level. Can show only items below reorder level.',
    module: 'inventory',
    permission: 'inventory.stock.view',
    args: z.object({ item: z.string().max(80).optional(), lowOnly: z.boolean().default(false), limit: limit(20) }),
    parameters: { type: 'object', properties: { item: { type: 'string', description: 'Part of the item name or SKU' }, lowOnly: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 20 } } },
    run: async (_ctx, a) => {
      const rows = await db().$queryRaw<{ id: string; name: string; unit: string; qty: string; reorder: string | null }[]>`
        SELECT i.id, i.name, i.unit, COALESCE(SUM(b.quantity), 0)::text AS qty, i.reorder_level::text AS reorder
          FROM items i LEFT JOIN stock_balances b ON b.item_id = i.id
         WHERE i.track_stock AND i.is_active ${a.item ? Prisma.sql`AND (i.name ILIKE ${`%${a.item}%`} OR i.sku ILIKE ${`%${a.item}%`})` : Prisma.empty}
         GROUP BY i.id
        ${a.lowOnly ? Prisma.sql`HAVING i.reorder_level IS NOT NULL AND COALESCE(SUM(b.quantity), 0) < i.reorder_level` : Prisma.empty}
         ORDER BY ${a.lowOnly ? Prisma.sql`COALESCE(SUM(b.quantity), 0) - i.reorder_level` : Prisma.sql`i.name`} LIMIT ${a.limit}`;
      return {
        data: rows.map((r) => ({ item: r.name, inStock: `${Number(r.qty)} ${r.unit}`, reorderLevel: r.reorder === null ? null : `${Number(r.reorder)} ${r.unit}` })),
        sources: rows.slice(0, 5).map((r) => ({ label: r.name, link: app(`/app/m/inventory/items/${r.id}`) })),
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,

  {
    name: 'purchase_summary',
    status: 'Adding up purchases',
    description: 'Supplier bills in the period: count, total, paid, and what the business owes suppliers now, with the top suppliers.',
    module: 'inventory',
    permission: 'inventory.supplier_bill.view',
    args: z.object(Period),
    parameters: { type: 'object', properties: PERIOD },
    run: async (ctx, a) => {
      const r = dateOnlyRange(a);
      const live = { kind: 'purchase_bill', status: { notIn: ['draft', 'cancelled'] }, ...scopeWhere(ctx) };
      const [agg, open, top] = await Promise.all([
        db().purchaseDocument.aggregate({ where: { ...live, issueDate: { gte: r.gte, lt: r.lt } }, _sum: { totalPaise: true, paidPaise: true }, _count: true }),
        db().purchaseDocument.findMany({ where: live, select: { totalPaise: true, paidPaise: true, returnedPaise: true } }),
        db().purchaseDocument.groupBy({ by: ['contactId'], where: { ...live, issueDate: { gte: r.gte, lt: r.lt } }, _sum: { totalPaise: true }, orderBy: { _sum: { totalPaise: 'desc' } }, take: 5 }),
      ]);
      const names = await db().contact.findMany({ where: { id: { in: top.map((t) => t.contactId) } }, select: { id: true, name: true } });
      return {
        data: {
          period: `${r.from} to ${r.to}`,
          bills: agg._count,
          purchases: rupees(agg._sum.totalPaise),
          paidOnThese: rupees(agg._sum.paidPaise),
          owedToSuppliersNow: rupees(open.reduce((t, d) => t + Math.max(0, Number(d.totalPaise - d.paidPaise - d.returnedPaise)), 0)),
          topSuppliers: top.map((t) => ({ supplier: names.find((n) => n.id === t.contactId)?.name ?? null, purchases: rupees(t._sum.totalPaise) })),
        },
        sources: [{ label: 'Supplier bills', link: app('/app/m/purchase') }],
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,

  {
    name: 'expense_summary',
    status: 'Adding up expenses',
    description: 'Expenses in the period: total and the largest categories.',
    module: 'finance',
    permission: 'finance.expense.view',
    args: z.object(Period),
    parameters: { type: 'object', properties: PERIOD },
    run: async (ctx, a) => {
      const r = dateOnlyRange(a);
      const where = { paidOn: { gte: r.gte, lt: r.lt }, ...scopeWhere(ctx) };
      const [agg, cats] = await Promise.all([
        db().expense.aggregate({ where, _sum: { amountPaise: true }, _count: true }),
        db().expense.groupBy({ by: ['category'], where, _sum: { amountPaise: true }, orderBy: { _sum: { amountPaise: 'desc' } }, take: 8 }),
      ]);
      return {
        data: { period: `${r.from} to ${r.to}`, expenses: agg._count, total: rupees(agg._sum.amountPaise), byCategory: cats.map((c) => ({ category: c.category, amount: rupees(c._sum.amountPaise) })) },
        sources: [{ label: 'Expenses', link: app('/app/m/finance/expenses') }],
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,

  {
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
  } satisfies ToolDef<z.ZodTypeAny>,

  {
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
  } satisfies ToolDef<z.ZodTypeAny>,

  {
    name: 'appointments',
    status: 'Checking appointments',
    description: 'Appointments on one day (default today) with time, service, customer and status.',
    module: 'bookings',
    permission: 'bookings.appointment.view',
    args: z.object({ date: Day.optional() }),
    parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' } } },
    run: async (_ctx, a) => {
      const d = a.date ?? istToday();
      const from = new Date(`${d}T00:00:00+05:30`);
      const rows = await db().appointment.findMany({ where: { kind: 'appointment', startAt: { gte: from, lt: new Date(from.getTime() + DAY) } }, orderBy: { startAt: 'asc' }, take: 50 });
      return {
        data: { date: d, appointments: rows.map((x) => ({ time: new Date(x.startAt.getTime() + 330 * 60_000).toISOString().slice(11, 16), service: x.title, customer: x.guestName, status: x.status })) },
        sources: [{ label: 'Calendar', link: app('/app/m/bookings') }],
      };
    },
  } satisfies ToolDef<z.ZodTypeAny>,
] as ToolDef<z.ZodTypeAny>[];

export const TOOL_NAMES = tools.map((t) => t.name);

/** The tools this person may use now: module open on the plan, and their role has the permission */
export async function toolsFor(ctx: TenantCtx) {
  const [ent, perms] = await Promise.all([getEntitlements(ctx.tenantId), getRolePermissions(ctx.roleId)]);
  return tools.filter((t) => ent.modules[t.module]?.status !== 'inactive' && perms.has(t.permission));
}

export const specsOf = (list: { name: string; description: string; parameters: Record<string, unknown> }[]): ToolSpec[] => list.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));

/** Bank account, card, Aadhaar and PAN numbers never reach a model */
export function maskSensitive(text: string): string {
  return text
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN hidden]')
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[card hidden]')
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[number hidden]')
    .replace(/\b\d{9,18}\b/g, '[number hidden]');
}

/** Run one call the model asked for, as the person, with their scope for that tool */
export async function runTool(ctx: TenantCtx, name: string, rawArgs: string): Promise<{ ok: boolean; result: string; sources: Source[]; status: string }> {
  const t = (await toolsFor(ctx)).find((x) => x.name === name);
  if (!t) return { ok: false, result: JSON.stringify({ error: `No tool ${name} for this person` }), sources: [], status: 'Checking' };
  let args: unknown;
  try {
    args = t.args.parse(rawArgs ? JSON.parse(rawArgs) : {});
  } catch {
    return { ok: false, result: JSON.stringify({ error: 'Arguments were not valid; check the field names and formats' }), sources: [], status: t.status };
  }
  const perms = await getRolePermissions(ctx.roleId);
  const scope = perms.get(t.permission) as TenantCtx['scope'];
  const scoped: TenantCtx = { ...ctx, scope, teamUserIds: scope === 'team' ? await loadTeamUsers(ctx.tenantId, ctx.memberId, ctx.userId) : undefined };
  const out = await t.run(scoped, args);
  const text = maskSensitive(JSON.stringify(out.data));
  return { ok: true, result: text.length > 6000 ? `${text.slice(0, 6000)}…(cut)` : text, sources: out.sources, status: t.status };
}
