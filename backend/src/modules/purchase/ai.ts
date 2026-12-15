import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../../kernel/db';
import { scopeWhere } from '../../kernel/query';
import { app, dateOnlyRange, Period, PERIOD, rupees, tool, type ToolDef } from '../ai/contract';

// What AI may use from Purchase (see modules/ai/contract.ts for the boundary): supplier bill totals for Ask AHEAD, and supplier and bill lookups for bill capture.
// Everything runs as the asking person, with their role's scope and row-level security.

export const purchaseTools: ToolDef[] = [
  tool({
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
  }),
];

const supplierSelect = { id: true, name: true, companyName: true } as const;

/** The supplier a captured bill is from: by GSTIN, else by the first words of the name on the bill */
export async function findSupplier(gstin: string | null, name: string | null) {
  if (gstin) {
    const byGstin = await db().contact.findFirst({ where: { type: 'supplier', gstin }, select: supplierSelect });
    if (byGstin) return byGstin;
  }
  if (!name) return null;
  // Bills print the business name, so it is matched against the person's name too
  const words = name.split(/\s+/).slice(0, 2).join(' ');
  return db().contact.findFirst({ where: { type: 'supplier', OR: [{ companyName: { contains: words, mode: 'insensitive' } }, { name: { contains: words, mode: 'insensitive' } }] }, select: supplierSelect });
}

/** This supplier's bill with this number, if it was already entered */
export const findSupplierBill = (contactId: string, supplierRef: string) =>
  db().purchaseDocument.findFirst({ where: { contactId, supplierRef, kind: 'purchase_bill', status: { not: 'cancelled' } }, select: { id: true, number: true } });

/** True when the person can see this purchase document (bill capture marks the bill it became) */
export const billExists = async (id: string) => !!(await db().purchaseDocument.findUnique({ where: { id }, select: { id: true } }));

/** Totals of saved (not cancelled) bills, in paise, for checking bill capture against them */
export async function billTotals(client: Pick<Prisma.TransactionClient, 'purchaseDocument'>, ids: string[]) {
  if (!ids.length) return new Map<string, bigint>();
  const rows = await client.purchaseDocument.findMany({ where: { id: { in: ids }, status: { not: 'cancelled' } }, select: { id: true, totalPaise: true } });
  return new Map(rows.map((r) => [r.id, r.totalPaise]));
}

