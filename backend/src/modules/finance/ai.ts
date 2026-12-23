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
    run: async (ctx, a, { hideAmounts }) => {
      const r = dateOnlyRange(a);
      // Salaries leave the total too, or the answer would give them away
      const salary = ['salary', 'salaries', 'wage', 'payroll'].map((w) => ({ category: { contains: w, mode: 'insensitive' as const } }));
      const where = { AND: [{ paidOn: { gte: r.gte, lt: r.lt } }, scopeWhere(ctx), hideAmounts ? { NOT: { OR: salary } } : {}] };
      const [agg, cats] = await Promise.all([
        db().expense.aggregate({ where, _sum: { amountPaise: true }, _count: true }),
        db().expense.groupBy({ by: ['category'], where, _sum: { amountPaise: true }, orderBy: { _sum: { amountPaise: 'desc' } }, take: 8 }),
      ]);
      return {
        data: { period: `${r.from} to ${r.to}`, expenses: agg._count, total: rupees(agg._sum.amountPaise), byCategory: cats.map((c) => ({ category: c.category, amount: rupees(c._sum.amountPaise) })), ...(hideAmounts ? { note: 'Salaries and wages are not included: this business hides them from AI.' } : {}) },
        sources: [{ label: 'Expenses', link: app('/app/m/finance/expenses') }],
      };
    },
  }),
];
