import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { db, withTenant } from '../../kernel/db';
import { AppError, notFound } from '../../kernel/errors';
import { loadTeamUsers, scopeSql, scopeWhere } from '../../kernel/query';
import type { TenantCtx } from '../../kernel/context';
import { getRolePermissions } from '../access/service';
import { app, dateOnlyRange, day, istToday, limit, Period, PERIOD, range, rupees, tool, type ToolDef } from '../ai/contract';

// What AI may use from Billing (see modules/ai/contract.ts for the boundary): sales, invoices, dues and best sellers for Ask AHEAD, and the facts of one invoice or quotation for writing help.
// Everything runs as the asking person, with their role's scope and row-level security.

export const billingTools: ToolDef[] = [
  tool({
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
  }),
  tool({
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
  }),
  tool({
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
  }),
  tool({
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
  }),
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A date as people write it in India: 26 Nov 2026 (dates are stored as the day itself, in UTC) */
const written = (d: Date | null) => (d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : null);

/** One invoice or quotation the person may see, as plain lines of facts (writing help) */
export async function saleDocumentFacts(ctx: TenantCtx, id: string, kind: 'invoice' | 'quotation') {
  const permission = kind === 'invoice' ? 'billing.invoice.view' : 'sales.quotation.view';
  const perms = await getRolePermissions(ctx.roleId);
  const scope = perms.get(permission) as TenantCtx['scope'] | undefined;
  if (!scope) throw new AppError('PERMISSION_DENIED', 'You do not have access to this record.');
  const scoped: TenantCtx = { ...ctx, scope, teamUserIds: scope === 'team' ? await loadTeamUsers(ctx.tenantId, ctx.memberId, ctx.userId) : undefined };
  const d = await withTenant(ctx, () => db().salesDocument.findFirst({ where: { id, kind, ...scopeWhere(scoped) } }));
  if (!d) throw notFound(kind === 'invoice' ? 'Invoice' : 'Quotation');
  const buyer = d.buyer as { name?: string };
  const due = d.totalPaise - d.paidPaise - d.creditedPaise;
  const late = kind === 'invoice' && due > 0n && d.dueDate ? Math.floor((Date.now() + 330 * 60_000 - d.dueDate.getTime()) / 86_400_000) : 0;
  return {
    status: d.status,
    lines: [
      `${kind === 'invoice' ? 'Invoice' : 'Quotation'} number: ${d.number ?? 'draft'}`,
      `Customer: ${buyer.name ?? 'the customer'}`,
      `Date: ${written(d.issueDate)}`,
      `Total: ${rupees(d.totalPaise)}`,
      ...(kind === 'invoice' ? [`Paid so far: ${rupees(d.paidPaise)}`, `Still due: ${rupees(due)}`, `Due date: ${written(d.dueDate) ?? 'not set'}`, ...(late > 0 ? [`Overdue by ${late} days`] : [])] : []),
    ],
    due,
  };
}

