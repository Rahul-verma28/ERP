import { db } from '../../kernel/db';
import { scopeWhere } from '../../kernel/query';
import { z } from 'zod';
import { app, dateOnlyRange, Period, PERIOD, rupees, tool, type ToolDef } from '../ai/contract';

// What AI may use from Finance (see modules/ai/contract.ts for the boundary): expense totals by category for Ask AHEAD.
// Everything runs as the asking person, with their role's scope and row-level security.

export const financeTools: ToolDef[] = [
  tool({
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
  }),
];
